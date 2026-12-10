// atlas-pkgscan reads installed distribution metadata. It does not import packages.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"unicode/utf8"
)

const protocol = 1
const maxMetadataSize = 2 << 20

type request struct {
	Protocol int      `json:"protocol"`
	Sites    []string `json:"sites"`
}

type result struct {
	Protocol int                 `json:"protocol"`
	Sites    []map[string]header `json:"sites"`
}

type header struct {
	Name     string `json:"name"`
	Version  string `json:"version"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified_ns"`
}

// Accept plain PEP metadata headers. Python handles other layouts and legacy eggs.
func plainHeaders(data []byte) (pair [2]string, ok bool) {
	if !utf8.Valid(data) {
		return pair, false
	}
	fields := [...]string{"Metadata-Version: ", "Name: ", "Version: "}
	for i, prefix := range fields {
		line, rest, _ := bytes.Cut(data, []byte{'\n'})
		data = rest
		line = bytes.TrimSuffix(line, []byte{'\r'})
		if !bytes.HasPrefix(line, []byte(prefix)) {
			return pair, false
		}
		value := line[len(prefix):]
		if len(value) == 0 || len(value) > 128 {
			return pair, false
		}
		for _, b := range value {
			asciiAlnum := (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9')
			if !asciiAlnum && !strings.ContainsRune("._+-!", rune(b)) {
				return pair, false
			}
		}
		if i > 0 {
			pair[i-1] = string(value)
		}
	}
	// A leading space or tab on the next line continues the Version field.
	if len(data) > 0 && (data[0] == ' ' || data[0] == '\t') {
		return pair, false
	}
	return pair, true
}

func readHeader(path string) (header, bool) {
	var empty header
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxMetadataSize {
		return empty, false
	}
	f, err := os.Open(path)
	if err != nil {
		return empty, false
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxMetadataSize+1))
	if err != nil || len(data) > maxMetadataSize {
		return empty, false
	}
	pair, ok := plainHeaders(data)
	if !ok || int64(len(data)) != info.Size() {
		return empty, false
	}
	return header{Name: pair[0], Version: pair[1], Size: info.Size(), Modified: info.ModTime().UnixNano()}, true
}

func scanSite(site string) map[string]header {
	m := make(map[string]header)
	if !filepath.IsAbs(site) || strings.HasPrefix(filepath.ToSlash(site), "//") {
		return m
	}
	entries, err := os.ReadDir(site)
	if err != nil {
		return m
	}
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(strings.ToLower(name), ".dist-info") {
			continue
		}
		if pair, ok := readHeader(filepath.Join(site, name, "METADATA")); ok {
			m[name] = pair
		}
	}
	return m
}

func run(in io.Reader, out io.Writer) error {
	var req request
	decoder := json.NewDecoder(in)
	if err := decoder.Decode(&req); err != nil {
		return err
	}
	if req.Protocol != protocol {
		return fmt.Errorf("unsupported metadata protocol")
	}
	res := result{Protocol: protocol, Sites: make([]map[string]header, len(req.Sites))}
	jobs := make(chan int)
	var group sync.WaitGroup
	workers := min(8, runtime.GOMAXPROCS(0), len(req.Sites))
	for i := 0; i < workers; i++ {
		group.Add(1)
		go func() {
			defer group.Done()
			for index := range jobs {
				res.Sites[index] = scanSite(req.Sites[index])
			}
		}()
	}
	for index := range req.Sites {
		jobs <- index
	}
	close(jobs)
	group.Wait()
	return json.NewEncoder(out).Encode(res)
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--version" {
		fmt.Println("atlas-pkgscan protocol 1", runtime.Version(), runtime.GOOS, runtime.GOARCH)
		return
	}
	if len(os.Args) != 1 || run(os.Stdin, os.Stdout) != nil {
		fmt.Fprintln(os.Stderr, "atlas-pkgscan: invalid request or output unavailable")
		os.Exit(1)
	}
}
