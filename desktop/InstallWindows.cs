// The NSIS portable launcher waits for Electron and locks the original EXE.
// Never replace an arbitrary path supplied by the UI. The destination is the
// running launcher's image and both binaries must be CloudDock portable builds.
using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Windows.Forms;

internal static class InstallWindows {
    static bool SamePath(string a, string b) {
        return String.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase);
    }

    static bool Product(string file, string version) {
        if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0) return false;
        var info = FileVersionInfo.GetVersionInfo(file);
        return info.ProductName == "CloudDock" && info.ProductVersion == version;
    }

    static string Hash(string file) {
        using (var algorithm = SHA256.Create())
        using (var stream = File.OpenRead(file))
            return BitConverter.ToString(algorithm.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static Process Start(string file, string userData) {
        var info = new ProcessStartInfo(file);
        info.UseShellExecute = false;
        info.WorkingDirectory = Path.GetDirectoryName(file);
        if (userData.Length > 0) info.Arguments = "\"--user-data-dir=" + userData + "\"";
        return Process.Start(info);
    }

    static int Main(string[] args) {
        if (args.Length != 8) return 1;
        var target = Path.GetFullPath(args[2]);
        var update = Path.GetFullPath(args[3]);
        var dir = Path.GetDirectoryName(update);
        var backup = Path.Combine(dir, "previous.exe");
        string previous = args[4], version = args[5], digest = args[6], userData = args[7];
        bool replaced = false, exited = false;
        string original = null;
        try {
            using (var parent = Process.GetProcessById(Int32.Parse(args[0])))
            using (var launcher = Process.GetProcessById(Int32.Parse(args[1]))) {
                if (!SamePath(launcher.MainModule.FileName, target) ||
                    !target.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
                    !SamePath(Path.GetDirectoryName(dir), Path.GetDirectoryName(target)) ||
                    !Path.GetFileName(dir).StartsWith(".clouddock-update-", StringComparison.Ordinal) ||
                    (File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0 ||
                    Path.GetFileName(update) != "CloudDock-" + version + "-win-x64.exe" ||
                    new Version(version) <= new Version(previous) || userData.Contains("\"") ||
                    !Product(target, previous) || !Product(update, version) ||
                    Hash(update) != digest || File.Exists(backup)) return 2;
                original = Hash(target);
                Console.WriteLine("ready");
                if (Console.ReadLine() != "install") return 3;
                if (!parent.WaitForExit(60000) || !launcher.WaitForExit(60000)) return 4;
                exited = true;
                if (Hash(target) != original || Hash(update) != digest) throw new IOException();
            }
            File.Replace(update, target, backup);
            replaced = true;
            if (Hash(target) != digest) throw new IOException();
            using (var launched = Start(target, userData)) {
                if (launched == null || (launched.WaitForExit(12000) && launched.ExitCode != 0))
                    throw new IOException();
            }
        } catch {
            if (!exited) return 5;
            try {
                if (replaced && File.Exists(backup)) File.Replace(backup, target, null);
                if (Product(target, previous) && Hash(target) == original) Start(target, userData);
            } catch { /* Keep the backup if Windows cannot restore it. */ }
            MessageBox.Show("更新未完成。请检查应用目录权限并重新打开 CloudDock。\n" +
                (File.Exists(backup) ? "原版备份位于 " + backup : ""), "CloudDock 更新", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 6;
        }
        try {
            File.Delete(backup);
            Directory.Delete(dir, false);
        } catch { /* Nonempty staging directories must never be deleted recursively. */ }
        return 0;
    }
}
