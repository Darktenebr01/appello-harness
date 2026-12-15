// Appello Harness Windows installer bootstrap.
// Single-file setup exe: the payload zip (appello-harness.zip) is embedded as a
// managed resource named "payload.zip", extracted to
// %LOCALAPPDATA%\AppelloHarness\payload and installed by the PowerShell installer
// that travels inside the payload (remote\installer\install.ps1).
//
// Build with installer\build-installer.ps1 (uses the .NET Framework csc.exe).
// Flags: --silent  --remote-dir <path>  --no-node-install  --uninstall  --help

using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;

static class AppelloHarnessInstaller
{
    const string ResourceName = "payload.zip";

    static int Main(string[] args)
    {
        bool silent = false, uninstall = false, noNode = false;
        string remoteDir = null;

        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].ToLowerInvariant();
            if (a == "--silent" || a == "/s") silent = true;
            else if (a == "--uninstall") uninstall = true;
            else if (a == "--no-node-install") noNode = true;
            else if (a == "--remote-dir" && i + 1 < args.Length) remoteDir = args[++i];
            else if (a == "--help" || a == "/?") { PrintHelp(); return 0; }
            else { Console.Error.WriteLine("unknown argument: " + args[i]); PrintHelp(); return 2; }
        }

        try
        {
            Console.WriteLine("Appello Harness Setup");
            Console.WriteLine("------------------");

            if (!silent && !uninstall)
            {
                Console.Write("Install Appello Harness on this machine? [Y/n] ");
                string answer = Console.ReadLine();
                if (answer != null && answer.Trim().Length > 0 && !answer.Trim().ToLowerInvariant().StartsWith("y"))
                {
                    Console.WriteLine("Cancelled.");
                    return 1;
                }
            }

            string payloadDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AppelloHarness", "payload");
            if (Directory.Exists(payloadDir)) Directory.Delete(payloadDir, true);
            Directory.CreateDirectory(payloadDir);

            Console.WriteLine("Extracting payload...");
            ExtractPayload(payloadDir);

            if (uninstall)
            {
                string unPs = Path.Combine(payloadDir, @"remote\installer\uninstall.ps1");
                if (!File.Exists(unPs)) unPs = Path.Combine(payloadDir, @"appello-harness\remote\installer\uninstall.ps1");
                return RunPowerShell(unPs, "", silent);
            }

            string root = FindPayloadRoot(payloadDir);
            string installPs = Path.Combine(root, @"remote\installer\install.ps1");
            if (!File.Exists(installPs)) installPs = Path.Combine(root, "install.ps1");
            if (!File.Exists(installPs))
            {
                Console.Error.WriteLine("install.ps1 not found inside the payload (" + root + ")");
                return 3;
            }

            StringBuilder sb = new StringBuilder();
            sb.Append("-Source \"").Append(root).Append("\"");
            if (!string.IsNullOrEmpty(remoteDir)) sb.Append(" -RemoteDir \"").Append(remoteDir).Append("\"");
            if (noNode) sb.Append(" -NoNodeInstall");
            if (silent) sb.Append(" -Quiet");
            return RunPowerShell(installPs, sb.ToString(), silent);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("installer failed: " + ex.Message);
            return 4;
        }
    }

    static string FindPayloadRoot(string extractedDir)
    {
        if (File.Exists(Path.Combine(extractedDir, "manifest.json"))) return extractedDir;
        string nested = Path.Combine(extractedDir, "appello-harness");
        if (File.Exists(Path.Combine(nested, "manifest.json"))) return nested;
        return extractedDir;
    }

    static void ExtractPayload(string targetDir)
    {
        Assembly asm = Assembly.GetExecutingAssembly();
        using (Stream res = asm.GetManifestResourceStream(ResourceName))
        {
            if (res == null)
            {
                // fallback for a dev build without the embedded payload
                string beside = Path.Combine(Path.GetDirectoryName(asm.Location), "appello-harness.zip");
                if (!File.Exists(beside)) throw new Exception("embedded payload.zip missing; place appello-harness.zip beside the exe");
                using (FileStream fs = File.OpenRead(beside))
                {
                    ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read);
                    zip.ExtractToDirectory(targetDir);
                }
                return;
            }
            using (ZipArchive zip = new ZipArchive(res, ZipArchiveMode.Read))
            {
                zip.ExtractToDirectory(targetDir);
            }
        }
    }

    static int RunPowerShell(string script, string extraArgs, bool silent)
    {
        if (!File.Exists(script))
        {
            Console.Error.WriteLine("script not found: " + script);
            return 3;
        }
        string arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"";
        if (!string.IsNullOrEmpty(extraArgs)) arguments += " " + extraArgs;

        ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", arguments);
        psi.UseShellExecute = false;
        psi.RedirectStandardOutput = silent;
        psi.RedirectStandardError = silent;

        using (Process p = Process.Start(psi))
        {
            if (silent)
            {
                string outText = p.StandardOutput.ReadToEnd();
                string errText = p.StandardError.ReadToEnd();
                p.WaitForExit();
                if (outText.Trim().Length > 0) Console.WriteLine(outText);
                if (errText.Trim().Length > 0) Console.Error.WriteLine(errText);
            }
            else
            {
                p.WaitForExit();
            }
            return p.ExitCode;
        }
    }

    static void PrintHelp()
    {
        Console.WriteLine("AppelloHarness-Setup.exe [--silent] [--remote-dir <path>] [--no-node-install] [--uninstall]");
        Console.WriteLine("  Installs pi + pi-remote into %USERPROFILE%\\.pi\\agent and %USERPROFILE%\\pi-remote.");
    }
}
