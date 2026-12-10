using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("本机能力图谱")]
[assembly: AssemblyProduct("本机能力图谱")]
[assembly: AssemblyDescription("以独立窗口打开本机能力图谱")]

internal static class AtlasLauncher
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    private sealed class HelperConfig { public int port { get; set; } }
    private sealed class HelperHealth { public string service { get; set; } }

    private static string FindChrome()
    {
        const string appPath = @"\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe";
        foreach (string hive in new[] { "HKEY_CURRENT_USER", "HKEY_LOCAL_MACHINE" })
        {
            string candidate = Registry.GetValue(hive + appPath, "", null) as string;
            if (!string.IsNullOrEmpty(candidate) && File.Exists(candidate.Trim('"')))
                return candidate.Trim('"');
        }
        foreach (var folder in new[] { Environment.SpecialFolder.ProgramFilesX86,
                                      Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData })
        {
            string candidate = Path.Combine(Environment.GetFolderPath(folder), @"Google\Chrome\Application\chrome.exe");
            if (File.Exists(candidate)) return candidate;
        }
        throw new FileNotFoundException("找不到 Google Chrome。可从工程目录的“打开分类网页.html”浏览图谱。");
    }

    private static bool HelperIsRunning(int port)
    {
        var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/health");
        request.Proxy = null;
        request.Timeout = 300;
        request.ReadWriteTimeout = 300;
        try
        {
            using (var response = request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream()))
            {
                var health = Json.Deserialize<HelperHealth>(reader.ReadToEnd());
                return health != null && health.service == "local-capability-atlas";
            }
        }
        catch (WebException) { return false; }
    }

    private static void WakeEnabledHelper(string root)
    {
        string shortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "本机能力图谱-打开时更新.lnk");
        string config = Path.Combine(root, @"data\auto-update-config.json");
        if (!File.Exists(shortcut) || !File.Exists(config)) return;
        var settings = Json.Deserialize<HelperConfig>(File.ReadAllText(config));
        if (settings == null || settings.port < 1 || settings.port > 65535 || HelperIsRunning(settings.port)) return;

        // Only wake the existing, enabled pythonw launcher belonging to this atlas.
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(shortcut);
        string target = link.TargetPath;
        string args = link.Arguments;
        string expected = "\"" + Path.Combine(root, "auto_update_service.py") + "\" serve";
        if (!string.Equals(Path.GetFileName(target), "pythonw.exe", StringComparison.OrdinalIgnoreCase)
            || !string.Equals(args, expected, StringComparison.OrdinalIgnoreCase) || !File.Exists(target)) return;
        using (Process.Start(new ProcessStartInfo(target, args) {
            UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden, WorkingDirectory = root
        })) { }
        for (int i = 0; i < 12 && !HelperIsRunning(settings.port); i++) Thread.Sleep(100);
    }

    [STAThread]
    private static void Main()
    {
        try
        {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string page = Path.Combine(root, "打开分类网页.html");
            if (!File.Exists(page)) throw new FileNotFoundException("找不到图谱文件“打开分类网页.html”。");
            string chrome = FindChrome();
            try { WakeEnabledHelper(root); }
            catch (Exception) { /* The offline atlas remains usable when its optional helper is unavailable. */ }
            string url = new Uri(page).AbsoluteUri + "#relations";
            using (Process.Start(new ProcessStartInfo(chrome, "--app=\"" + url + "\"") {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = root
            })) { }
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "本机能力图谱", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
