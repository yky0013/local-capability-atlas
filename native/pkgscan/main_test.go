package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestPlainHeaders(t *testing.T) {
	base := []byte("Metadata-Version: 2.4\r\nName: Fixture-Pkg\r\nVersion: 2+local\r\nSummary: café\r\n\r\n中文正文")
	pair, ok := plainHeaders(base)
	if !ok || pair != [2]string{"Fixture-Pkg", "2+local"} {
		t.Fatal(pair, ok)
	}
	for _, input := range [][]byte{
		[]byte("Metadata-Version: 2.4\nName: Fixture\nVersion: 1.0\n continued"),
		[]byte("Metadata-Version: 2.4\nName: A \nVersion: 1.0\n"),
		[]byte("Metadata-Version: 2.4\nName: =?utf-8?q?A?=\nVersion: 1\n"),
		[]byte("Metadata-Version: 2.4\nVersion: 1\nName: A\n"),
		append(append([]byte(nil), base...), 0xff),
	} {
		if _, ok := plainHeaders(input); ok {
			t.Fatalf("noncanonical header was accepted")
		}
	}
}

func TestBatchOrderAndFallback(t *testing.T) {
	first, second := t.TempDir(), t.TempDir()
	dir := filepath.Join(second, "fixture-1.dist-info")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "METADATA"), []byte("Metadata-Version: 2.1\nName: fixture\nVersion: 1\n"), 0644); err != nil {
		t.Fatal(err)
	}
	input, _ := json.Marshal(request{Protocol: 1, Sites: []string{first, second}})
	var out bytes.Buffer
	if err := run(bytes.NewReader(input), &out); err != nil {
		t.Fatal(err)
	}
	var got result
	if err := json.Unmarshal(out.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dir, "METADATA"))
	if err != nil {
		t.Fatal(err)
	}
	expect := []map[string]header{{}, {"fixture-1.dist-info": {Name: "fixture", Version: "1", Size: info.Size(), Modified: info.ModTime().UnixNano()}}}
	if got.Protocol != 1 || !reflect.DeepEqual(got.Sites, expect) {
		t.Fatal(got)
	}
	if err := run(bytes.NewBufferString("{}"), &out); err == nil {
		t.Fatal("missing protocol accepted")
	}
}
