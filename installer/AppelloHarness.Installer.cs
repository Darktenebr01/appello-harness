// Appello Harness Windows installer.
// Single-file setup exe: the payload zip (appello-harness.zip) is embedded as a
// managed resource named "payload.zip". The WinForms wizard extracts it to
// %LOCALAPPDATA%\AppelloHarness\payload and runs the PowerShell installer from
// the payload (remote\installer\install.ps1).
//
// Build with installer\build-installer.ps1 (uses .NET Framework csc.exe).
// Flags: --silent  --remote-dir <path>  --no-node-install  --uninstall  --help
//        --wait-pid <pid>  --launch-app (used by the in-app updater)

using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

static class AppelloHarnessInstaller
{
    const string ResourceName = "payload.zip";

    [DllImport("kernel32.dll")]
    static extern bool AttachConsole(int dwProcessId);

    [STAThread]
    static int Main(string[] args)
    {
        bool silent = false, uninstall = false, noNode = false, launchApp = false;
        int waitPid = 0;
        string remoteDir = null;

        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].ToLowerInvariant();
            if (a == "--silent" || a == "/s") silent = true;
            else if (a == "--uninstall") uninstall = true;
            else if (a == "--no-node-install") noNode = true;
            else if (a == "--launch-app") launchApp = true;
            else if (a == "--wait-pid" && i + 1 < args.Length)
            {
                if (!int.TryParse(args[++i], out waitPid)) waitPid = 0;
            }
            else if (a == "--remote-dir" && i + 1 < args.Length) remoteDir = args[++i];
            else if (a == "--help" || a == "/?") { AttachConsole(-1); PrintHelp(); return 0; }
            else
            {
                AttachConsole(-1);
                Console.Error.WriteLine("unknown argument: " + args[i]);
                PrintHelp();
                return 2;
            }
        }

        if (waitPid > 0)
        {
            try
            {
                using (Process waiting = Process.GetProcessById(waitPid))
                {
                    if (!waiting.WaitForExit(60000)) return 5;
                }
            }
            catch (ArgumentException)
            {
                // The desktop app already exited.
            }
            catch
            {
                // Best effort: continue only if the process is already gone.
            }
            System.Threading.Thread.Sleep(500);
        }

        if (silent && launchApp && !uninstall)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            return RunUpdate(noNode, remoteDir);
        }

        if (silent || uninstall)
        {
            AttachConsole(-1);
            int code;
            try
            {
                code = InstallerEngine.RunHeadless(silent, uninstall, noNode, remoteDir);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("installer failed: " + ex.Message);
                code = 4;
            }
            return code;
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        InstallerForm form = new InstallerForm(noNode, remoteDir);
        Application.Run(form);
        return form.ExitCode;
    }

    static int RunUpdate(bool noNode, string remoteDir)
    {
        UpdateProgressForm form = new UpdateProgressForm();
        form.Shown += delegate
        {
            System.Threading.Thread worker = new System.Threading.Thread(delegate()
            {
                int code = 4;
                try
                {
                    string payloadDir = InstallerEngine.PayloadDir;
                    InstallerEngine.ExtractPayload(payloadDir, delegate(string line) { form.Report(line); });
                    string root = InstallerEngine.FindPayloadRoot(payloadDir);
                    code = InstallerEngine.RunInstallScript(
                        root,
                        remoteDir,
                        noNode,
                        true,
                        delegate(string line) { form.Report(line); });
                }
                catch (Exception ex)
                {
                    form.Report("Update failed: " + ex.Message);
                    code = 4;
                }
                try
                {
                    form.BeginInvoke((Action)delegate { form.Complete(code); });
                }
                catch { }
            });
            worker.IsBackground = true;
            worker.Start();
        };
        Application.Run(form);
        if (form.ExitCode != 0)
        {
            try
            {
                MessageBox.Show(
                    "The Appello Harness update did not finish (exit code " + form.ExitCode + ").\r\n\r\n" +
                    "The current app will be reopened. You can try again or download the release from GitHub.",
                    "Appello Harness Setup",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
            }
            catch { }
        }
        TryLaunchApp(remoteDir);
        return form.ExitCode;
    }

    static void PrintHelp()
    {
        Console.WriteLine("Appello Harness Setup");
        Console.WriteLine("  AppelloHarness-Setup.exe [--silent] [--remote-dir <path>] [--no-node-install] [--uninstall]");
        Console.WriteLine("                            [--wait-pid <pid>] [--launch-app]");
        Console.WriteLine("  Installs the desktop app, pi runtime, pi-remote web UI and shortcuts.");
        Console.WriteLine("  --silent runs without the wizard; --remote-dir changes the pi-remote folder.");
        Console.WriteLine("  --wait-pid waits for an app to exit; --launch-app reopens it after silent setup.");
    }

    static void TryLaunchApp(string remoteDir)
    {
        try
        {
            string root = remoteDir;
            if (string.IsNullOrEmpty(root))
            {
                root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "pi-remote");
            }
            string exe = Path.Combine(root, "desktop", "AppelloHarness.exe");
            if (!File.Exists(exe)) return;
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exe;
            psi.WorkingDirectory = Path.GetDirectoryName(exe);
            psi.UseShellExecute = true;
            Process.Start(psi);
        }
        catch { }
    }
}

class UpdateProgressForm : Form
{
    readonly Label _status = new Label();
    readonly ProgressBar _bar = new ProgressBar();
    bool _done;
    public int ExitCode = 4;

    public UpdateProgressForm()
    {
        Text = "Appello Harness Update";
        ClientSize = new Size(460, 136);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        ControlBox = false;
        BackColor = Color.FromArgb(24, 24, 26);
        ForeColor = Color.FromArgb(232, 232, 237);
        Font = new Font("Segoe UI", 9.5F, FontStyle.Regular);

        Label heading = new Label();
        heading.AutoSize = true;
        heading.Text = "Installing the Appello Harness update";
        heading.Font = new Font("Segoe UI", 12F, FontStyle.Bold);
        heading.Location = new Point(24, 22);

        _status.AutoSize = false;
        _status.AutoEllipsis = true;
        _status.Text = "Preparing...";
        _status.ForeColor = Color.FromArgb(178, 180, 190);
        _status.Location = new Point(24, 66);
        _status.Size = new Size(412, 22);

        _bar.Location = new Point(24, 98);
        _bar.Size = new Size(412, 16);
        _bar.Style = ProgressBarStyle.Marquee;

        Controls.Add(heading);
        Controls.Add(_status);
        Controls.Add(_bar);
    }

    public void Report(string line)
    {
        if (IsDisposed) return;
        if (InvokeRequired)
        {
            try { BeginInvoke((Action<string>)Report, line); } catch { }
            return;
        }
        if (string.IsNullOrWhiteSpace(line)) return;
        string text = line.Trim();
        if (text.Length > 90) text = text.Substring(0, 90) + "...";
        _status.Text = text;
    }

    public void Complete(int code)
    {
        if (IsDisposed) return;
        _done = true;
        ExitCode = code;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!_done)
        {
            e.Cancel = true;
            return;
        }
        base.OnFormClosing(e);
    }
}

static class InstallerEngine
{
    public static string PayloadDir
    {
        get
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AppelloHarness", "payload");
        }
    }

    public static Icon LoadLogoIcon()
    {
        try
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream s = asm.GetManifestResourceStream("appello.ico"))
            {
                if (s != null) return new Icon(s, 64, 64);
            }
        }
        catch { }
        try
        {
            Icon extracted = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            if (extracted != null) return new Icon(extracted, 64, 64);
        }
        catch { }
        try { return new Icon(SystemIcons.Application, 64, 64); }
        catch { return SystemIcons.Application; }
    }

    public static Image LoadLogoImage()
    {
        try
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream s = asm.GetManifestResourceStream("appello.png"))
            {
                if (s != null)
                {
                    using (Image tmp = Image.FromStream(s))
                    {
                        return new Bitmap(tmp);
                    }
                }
            }
        }
        catch { }
        try
        {
            using (Icon icon = LoadLogoIcon())
            {
                return icon.ToBitmap();
            }
        }
        catch { }
        return null;
    }

    public static string FindPayloadRoot(string extractedDir)
    {
        if (File.Exists(Path.Combine(extractedDir, "manifest.json"))) return extractedDir;
        string nested = Path.Combine(extractedDir, "appello-harness");
        if (File.Exists(Path.Combine(nested, "manifest.json"))) return nested;
        return extractedDir;
    }

    public static void ExtractPayload(string targetDir, Action<string> report)
    {
        if (Directory.Exists(targetDir)) Directory.Delete(targetDir, true);
        Directory.CreateDirectory(targetDir);
        if (report != null) report("Extracting payload...");

        Assembly asm = Assembly.GetExecutingAssembly();
        using (Stream res = asm.GetManifestResourceStream("payload.zip"))
        {
            if (res == null)
            {
                string beside = Path.Combine(Path.GetDirectoryName(asm.Location), "appello-harness.zip");
                if (!File.Exists(beside)) throw new Exception("embedded payload.zip missing; place appello-harness.zip beside the exe");
                using (FileStream fs = File.OpenRead(beside))
                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read))
                {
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

    public static int RunInstallScript(string root, string remoteDir, bool noNode, bool quiet, Action<string> report)
    {
        string installPs = Path.Combine(root, @"remote\installer\install.ps1");
        if (!File.Exists(installPs)) installPs = Path.Combine(root, "install.ps1");
        if (!File.Exists(installPs)) throw new Exception("install.ps1 not found inside the payload (" + root + ")");

        StringBuilder sb = new StringBuilder();
        sb.Append("-Source \"").Append(root).Append("\"");
        if (!string.IsNullOrEmpty(remoteDir)) sb.Append(" -RemoteDir \"").Append(remoteDir).Append("\"");
        if (noNode) sb.Append(" -NoNodeInstall");
        if (quiet) sb.Append(" -Quiet");
        return RunPowerShell(installPs, sb.ToString(), report);
    }

    public static int RunPowerShell(string script, string extraArgs, Action<string> report)
    {
        if (!File.Exists(script)) throw new Exception("script not found: " + script);

        string arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\"";
        if (!string.IsNullOrEmpty(extraArgs)) arguments += " " + extraArgs;

        ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", arguments);
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.RedirectStandardInput = true;

        using (Process p = new Process())
        {
            p.StartInfo = psi;
            p.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null && report != null) report(e.Data);
            };
            p.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null && report != null) report(e.Data);
            };
            p.Start();
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            p.WaitForExit();
            return p.ExitCode;
        }
    }

    public static int RunHeadless(bool silent, bool uninstall, bool noNode, string remoteDir)
    {
        Console.WriteLine("Appello Harness Setup");
        Console.WriteLine("---------------------");

        string payloadDir = PayloadDir;
        ExtractPayload(payloadDir, delegate(string line)
        {
            if (line != null) Console.WriteLine(line);
        });

        if (uninstall)
        {
            string unPs = Path.Combine(payloadDir, @"remote\installer\uninstall.ps1");
            if (!File.Exists(unPs)) unPs = Path.Combine(payloadDir, @"appello-harness\remote\installer\uninstall.ps1");
            return RunPowerShell(unPs, "", delegate(string line)
            {
                if (line != null) Console.WriteLine(line);
            });
        }

        string root = FindPayloadRoot(payloadDir);
        return RunInstallScript(root, remoteDir, noNode, silent, delegate(string line)
        {
            if (line != null) Console.WriteLine(line);
        });
    }
}

class InstallerOptions
{
    public string RemoteDir;
    public bool NoNodeInstall;
    public bool DownloadModel;
    public bool DownloadLlamaCpp;
    public bool InstallLauncher;
}

class InstallResult
{
    public int ExitCode;
    public int OptionalExitCode;
    public string Error;
    public string OptionalError;
    public string Log;
    public string RemoteDir;
}

class InstallerForm : Form
{
    static readonly Color PageBack = Color.FromArgb(245, 245, 247);
    static readonly Color TextDark = Color.FromArgb(28, 28, 30);
    static readonly Color TextBody = Color.FromArgb(66, 67, 74);
    static readonly Color TextMuted = Color.FromArgb(110, 112, 122);
    static readonly Color Accent = Color.FromArgb(111, 142, 247);
    static readonly Color AccentDark = Color.FromArgb(91, 120, 230);
    static readonly Color BorderColor = Color.FromArgb(216, 217, 223);

    readonly bool _initialNoNode;
    readonly string _initialRemoteDir;
    readonly Icon _logoIcon;
    readonly Image _logoImage;

    Panel _header;
    Panel _footer;
    Panel _welcomePage;
    Panel _optionsPage;
    Panel _optionalPage;
    Panel _progressPage;
    Panel _finishPage;
    Panel _accentBar;
    PictureBox _logoBox;

    Button _backButton;
    Button _nextButton;
    Button _cancelButton;
    Label _footerHint;

    TextBox _remoteBox;
    CheckBox _nodeCheck;
    CheckBox _modelCheck;
    CheckBox _llamaCheck;
    CheckBox _launcherCheck;
    Label _progressDetail;
    ProgressBar _progressBar;
    Label _progressPercent;
    TextBox _logBox;

    Label _finishTitle;
    Label _finishText;
    TextBox _finishDetails;
    CheckBox _launchCheck;
    string _finishExe;

    BackgroundWorker _worker;
    bool _installing;
    bool _failed;
    int _page;
    string _lastRemoteDir;

    public int ExitCode { get; private set; }

    public InstallerForm(bool noNode, string remoteDir)
    {
        _initialNoNode = noNode;
        _lastRemoteDir = string.IsNullOrEmpty(remoteDir)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "pi-remote")
            : remoteDir;
        _initialRemoteDir = _lastRemoteDir;
        _logoIcon = InstallerEngine.LoadLogoIcon();
        _logoImage = InstallerEngine.LoadLogoImage();

        Text = "Appello Harness Setup";
        Icon = _logoIcon;
        ClientSize = new Size(820, 580);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = true;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96F, 96F);
        BackColor = PageBack;
        Font = new Font("Segoe UI", 9F, FontStyle.Regular, GraphicsUnit.Point);
        try { SuspendLayout(); } catch { }

        BuildHeader();
        BuildPages();
        BuildFooter();
        try { ResumeLayout(false); } catch { }

        _worker = new BackgroundWorker();
        _worker.WorkerReportsProgress = true;
        _worker.WorkerSupportsCancellation = false;
        _worker.DoWork += WorkerDoWork;
        _worker.ProgressChanged += WorkerProgressChanged;
        _worker.RunWorkerCompleted += WorkerCompleted;


        ShowPage(0);
    }

    static Font UiFont(float size, FontStyle style)
    {
        return new Font("Segoe UI", size, style, GraphicsUnit.Point);
    }

    void BuildHeader()
    {
        _header = new BrandHeader();
        _header.Bounds = new Rectangle(0, 0, 820, 112);
        Controls.Add(_header);

        _logoBox = new PictureBox();
        _logoBox.Bounds = new Rectangle(30, 24, 64, 64);
        _logoBox.SizeMode = PictureBoxSizeMode.Zoom;
        _logoBox.BackColor = Color.Transparent;
        _logoBox.Image = _logoImage;
        _header.Controls.Add(_logoBox);

        Label title = new Label();
        title.Text = "Appello Harness";
        title.Font = UiFont(21F, FontStyle.Bold);
        title.ForeColor = Color.White;
        title.AutoSize = true;
        title.BackColor = Color.Transparent;
        title.Location = new Point(108, 25);
        _header.Controls.Add(title);

        Label subtitle = new Label();
        subtitle.Text = "Remote Harness for Pi Coding Agent";
        subtitle.Font = UiFont(10F, FontStyle.Regular);
        subtitle.ForeColor = Color.FromArgb(184, 188, 203);
        subtitle.AutoSize = true;
        subtitle.BackColor = Color.Transparent;
        subtitle.Location = new Point(111, 62);
        _header.Controls.Add(subtitle);

        Label tag = new Label();
        tag.Text = "SETUP";
        tag.Font = UiFont(9F, FontStyle.Bold);
        tag.ForeColor = Color.FromArgb(157, 176, 239);
        tag.TextAlign = ContentAlignment.MiddleRight;
        tag.Bounds = new Rectangle(640, 36, 150, 20);
        tag.BackColor = Color.Transparent;
        _header.Controls.Add(tag);
    }

    Panel MakePage()
    {
        Panel p = new Panel();
        p.Bounds = new Rectangle(0, 112, 820, 392);
        p.BackColor = PageBack;
        p.Visible = false;
        Controls.Add(p);
        return p;
    }

    Label AddLabel(Control parent, string text, float size, FontStyle style, Color color, int x, int y, int w, int h)
    {
        Label l = new Label();
        l.Text = text;
        l.Font = UiFont(size, style);
        l.ForeColor = color;
        l.BackColor = Color.Transparent;
        l.Bounds = new Rectangle(x, y, w, h);
        l.UseMnemonic = false;
        parent.Controls.Add(l);
        return l;
    }

    void BuildPages()
    {
        BuildWelcomePage();
        BuildOptionsPage();
        BuildOptionalPage();
        BuildProgressPage();
        BuildFinishPage();
    }

    void BuildWelcomePage()
    {
        _welcomePage = MakePage();

        AddLabel(_welcomePage, "Welcome to Appello Harness Setup", 18F, FontStyle.Bold, TextDark, 40, 22, 740, 34);
        AddLabel(_welcomePage,
            "Appello Harness gives you a native Windows desktop app and a browser UI for the pi coding agent. Setup installs everything for your Windows user account.",
            10F, FontStyle.Regular, TextBody, 40, 66, 740, 48);

        Panel info = new Panel();
        info.Bounds = new Rectangle(40, 132, 740, 164);
        info.BackColor = Color.White;
        _welcomePage.Controls.Add(info);

        _accentBar = new Panel();
        _accentBar.Bounds = new Rectangle(0, 0, 4, 164);
        _accentBar.BackColor = Accent;
        info.Controls.Add(_accentBar);

        AddLabel(info, "This setup installs:", 10F, FontStyle.Bold, TextDark, 20, 12, 700, 22);
        string[] items = new string[] {
            "\u2022  Desktop app, pi runtime, extensions, web UI and Local Launchers",
            "\u2022  Desktop and Start Menu shortcuts",
            "\u2022  Automatic Node.js check (winget can install it if needed)",
            "\u2022  Uninstaller entry under Windows Settings > Apps"
        };
        for (int i = 0; i < items.Length; i++)
        {
            AddLabel(info, items[i], 9.5F, FontStyle.Regular, TextBody, 20, 42 + i * 27, 700, 24);
        }

        AddLabel(_welcomePage,
            "No administrator rights are required. Everything is installed under %USERPROFILE%.",
            9.5F, FontStyle.Regular, TextMuted, 40, 318, 740, 24);
    }

    void BuildOptionsPage()
    {
        _optionsPage = MakePage();

        AddLabel(_optionsPage, "Choose install options", 18F, FontStyle.Bold, TextDark, 40, 22, 740, 34);
        AddLabel(_optionsPage,
            "Setup installs for your Windows user account. You can change the pi-remote folder or accept the default.",
            10F, FontStyle.Regular, TextBody, 40, 66, 740, 40);

        AddLabel(_optionsPage, "pi-remote folder", 9.5F, FontStyle.Bold, TextDark, 40, 116, 200, 22);

        _remoteBox = new TextBox();
        _remoteBox.Bounds = new Rectangle(40, 142, 628, 30);
        _remoteBox.Font = UiFont(10F, FontStyle.Regular);
        _remoteBox.BackColor = Color.White;
        _remoteBox.Text = _initialRemoteDir;
        _optionsPage.Controls.Add(_remoteBox);

        Button browse = MakeButton("Browse...", false);
        browse.Bounds = new Rectangle(680, 141, 100, 32);
        browse.Click += BrowseClick;
        _optionsPage.Controls.Add(browse);

        AddLabel(_optionsPage,
            "The pi runtime goes to %USERPROFILE%\\.pi\\agent, skills to %USERPROFILE%\\.agents\\skills, and shortcuts are created on your Desktop and Start Menu.",
            9F, FontStyle.Regular, TextMuted, 40, 184, 740, 42);

        _nodeCheck = new CheckBox();
        _nodeCheck.Text = "Install Node.js 22.19 or newer automatically with winget if it is missing";
        _nodeCheck.Font = UiFont(9.5F, FontStyle.Regular);
        _nodeCheck.ForeColor = TextBody;
        _nodeCheck.BackColor = PageBack;
        _nodeCheck.Bounds = new Rectangle(40, 248, 740, 26);
        _nodeCheck.Checked = !_initialNoNode;
        _optionsPage.Controls.Add(_nodeCheck);

        AddLabel(_optionsPage,
            "Node.js is required to run pi. If a compatible version is already installed, Setup leaves it alone.",
            9F, FontStyle.Regular, TextMuted, 40, 284, 740, 24);

        AddLabel(_optionsPage,
            "Click Next to choose optional downloads.",
            9.5F, FontStyle.Regular, TextMuted, 40, 328, 740, 24);
    }

    void BuildOptionalPage()
    {
        _optionalPage = MakePage();

        AddLabel(_optionalPage, "Optional downloads", 18F, FontStyle.Bold, TextDark, 40, 22, 740, 34);
        AddLabel(_optionalPage,
            "Tick any extras you want Setup to download now. You can leave everything unchecked and install these later with examples\\qwen4-local\\setup-qwen4.ps1.",
            10F, FontStyle.Regular, TextBody, 40, 66, 740, 44);

        _modelCheck = new CheckBox();
        _modelCheck.Text = "Swift-Qwen4-35B-A3B LiberShift model files (two GGUF files, about 30.4 GB)";
        _modelCheck.Font = UiFont(9.5F, FontStyle.Regular);
        _modelCheck.ForeColor = TextBody;
        _modelCheck.BackColor = PageBack;
        _modelCheck.Bounds = new Rectangle(40, 118, 740, 26);
        _optionalPage.Controls.Add(_modelCheck);
        AddLabel(_optionalPage,
            "Swift-Qwen4-35B-A3B-LiberShift-MACaQ-R-Q3_K_M.gguf and mmproj-Swift-Qwen4-35B-A3B-LiberShift-F16.gguf from Hugging Face. MTP drafting is built into the model.",
            9F, FontStyle.Regular, TextMuted, 64, 146, 716, 36);

        _llamaCheck = new CheckBox();
        _llamaCheck.Text = "llama.cpp Windows x64 CUDA runtime (CUDA 13.5 by default; auto: CUDA 12.4 for older NVIDIA, Vulkan or CPU)";
        _llamaCheck.Font = UiFont(9.5F, FontStyle.Regular);
        _llamaCheck.ForeColor = TextBody;
        _llamaCheck.BackColor = PageBack;
        _llamaCheck.Bounds = new Rectangle(40, 190, 740, 26);
        _optionalPage.Controls.Add(_llamaCheck);
        AddLabel(_optionalPage,
            "Downloaded from the latest ggml-org/llama.cpp Windows release. A non-CUDA folder is replaced with the CUDA build and ggml-cuda.dll + cudart are verified.",
            9F, FontStyle.Regular, TextMuted, 64, 218, 716, 22);

        _launcherCheck = new CheckBox();
        _launcherCheck.Text = "Qwen4 256K MTP Vision launcher and llama.cpp preset";
        _launcherCheck.Font = UiFont(9.5F, FontStyle.Regular);
        _launcherCheck.ForeColor = TextBody;
        _launcherCheck.BackColor = PageBack;
        _launcherCheck.Bounds = new Rectangle(40, 250, 740, 26);
        _optionalPage.Controls.Add(_launcherCheck);
        AddLabel(_optionalPage,
            "Copies the 256K MTP Vision launcher and qwen4-256k-mtp.ini preset into %USERPROFILE%\\.pi\\agent\\launchers. The preset serves Swift-Qwen4-35B-A3B-256K-MTP-Vision on port 8080 in router mode. Appello-managed launchers pinned to the old 35598 port are migrated with a .bak backup; set the llama.cpp URL to http://127.0.0.1:8080 and restart Appello Harness after updating.",
            9F, FontStyle.Regular, TextMuted, 64, 278, 716, 44);

        AddLabel(_optionalPage,
            "Optional downloads need an internet connection. The model files are about 30.4 GB; make sure the target drive has enough free space.",
            9F, FontStyle.Regular, TextMuted, 40, 326, 740, 34);
    }

    void BuildProgressPage()
    {
        _progressPage = MakePage();

        AddLabel(_progressPage, "Installing Appello Harness", 18F, FontStyle.Bold, TextDark, 40, 22, 740, 34);
        _progressDetail = AddLabel(_progressPage, "Preparing setup...", 9.5F, FontStyle.Regular, TextBody, 40, 68, 740, 24);
        _progressDetail.AutoEllipsis = true;

        _progressBar = new ProgressBar();
        _progressBar.Bounds = new Rectangle(40, 102, 660, 20);
        _progressBar.Minimum = 0;
        _progressBar.Maximum = 100;
        _progressBar.Style = ProgressBarStyle.Marquee;
        _progressBar.MarqueeAnimationSpeed = 30;
        _progressPage.Controls.Add(_progressBar);

        _progressPercent = new Label();
        _progressPercent.Bounds = new Rectangle(708, 99, 72, 26);
        _progressPercent.Font = UiFont(9.5F, FontStyle.Bold);
        _progressPercent.ForeColor = TextBody;
        _progressPercent.BackColor = PageBack;
        _progressPercent.TextAlign = ContentAlignment.MiddleRight;
        _progressPercent.Text = "...";
        _progressPage.Controls.Add(_progressPercent);

        AddLabel(_progressPage, "Details", 9.5F, FontStyle.Bold, TextDark, 40, 136, 200, 22);

        _logBox = new TextBox();
        _logBox.Bounds = new Rectangle(40, 160, 740, 198);
        _logBox.Multiline = true;
        _logBox.ReadOnly = true;
        _logBox.ScrollBars = ScrollBars.Both;
        _logBox.WordWrap = false;
        _logBox.BackColor = Color.White;
        _logBox.ForeColor = TextBody;
        _logBox.Font = new Font("Consolas", 8.25F, FontStyle.Regular, GraphicsUnit.Point);
        _progressPage.Controls.Add(_logBox);
    }

    void BuildFinishPage()
    {
        _finishPage = MakePage();

        _finishTitle = AddLabel(_finishPage, "Appello Harness is installed", 18F, FontStyle.Bold, TextDark, 40, 22, 740, 34);
        _finishText = AddLabel(_finishPage, "", 10F, FontStyle.Regular, TextBody, 40, 66, 740, 68);

        _finishDetails = new TextBox();
        _finishDetails.Bounds = new Rectangle(40, 142, 740, 118);
        _finishDetails.Multiline = true;
        _finishDetails.ReadOnly = true;
        _finishDetails.ScrollBars = ScrollBars.Vertical;
        _finishDetails.WordWrap = true;
        _finishDetails.BackColor = Color.White;
        _finishDetails.ForeColor = TextBody;
        _finishDetails.Font = UiFont(9F, FontStyle.Regular);
        _finishPage.Controls.Add(_finishDetails);

        _launchCheck = new CheckBox();
        _launchCheck.Text = "Launch Appello Harness";
        _launchCheck.Font = UiFont(9.5F, FontStyle.Regular);
        _launchCheck.ForeColor = TextBody;
        _launchCheck.BackColor = PageBack;
        _launchCheck.Bounds = new Rectangle(40, 278, 740, 26);
        _launchCheck.Checked = true;
        _finishPage.Controls.Add(_launchCheck);

        AddLabel(_finishPage,
            "You can also open it later from the Desktop or Start Menu shortcut.",
            9F, FontStyle.Regular, TextMuted, 40, 318, 740, 24);
    }

    Button MakeButton(string text, bool primary)
    {
        Button b = new Button();
        b.Text = text;
        b.Font = UiFont(9.5F, FontStyle.Regular);
        b.FlatStyle = FlatStyle.Flat;
        b.UseVisualStyleBackColor = false;
        b.Cursor = Cursors.Hand;
        b.Height = 34;
        b.Width = 96;
        if (primary)
        {
            b.BackColor = Accent;
            b.ForeColor = Color.White;
            b.FlatAppearance.BorderSize = 0;
            b.FlatAppearance.MouseOverBackColor = Color.FromArgb(134, 160, 255);
            b.FlatAppearance.MouseDownBackColor = Color.FromArgb(76, 103, 210);
        }
        else
        {
            b.BackColor = Color.White;
            b.ForeColor = TextDark;
            b.FlatAppearance.BorderSize = 1;
            b.FlatAppearance.BorderColor = BorderColor;
            b.FlatAppearance.MouseOverBackColor = Color.FromArgb(238, 239, 244);
            b.FlatAppearance.MouseDownBackColor = Color.FromArgb(226, 228, 236);
        }
        return b;
    }

    void BuildFooter()
    {
        _footer = new Panel();
        _footer.Bounds = new Rectangle(0, 504, 820, 76);
        _footer.BackColor = PageBack;
        Controls.Add(_footer);

        Panel line = new Panel();
        line.Bounds = new Rectangle(0, 0, 820, 1);
        line.BackColor = BorderColor;
        _footer.Controls.Add(line);

        _footerHint = new Label();
        _footerHint.Text = "Step 1 of 4";
        _footerHint.Font = UiFont(9F, FontStyle.Regular);
        _footerHint.ForeColor = TextMuted;
        _footerHint.BackColor = Color.Transparent;
        _footerHint.Bounds = new Rectangle(24, 28, 220, 22);
        _footer.Controls.Add(_footerHint);

        _backButton = MakeButton("Back", false);
        _backButton.Bounds = new Rectangle(492, 22, 96, 34);
        _backButton.Click += BackClick;
        _footer.Controls.Add(_backButton);

        _cancelButton = MakeButton("Cancel", false);
        _cancelButton.Bounds = new Rectangle(596, 22, 96, 34);
        _cancelButton.Click += CancelClick;
        _footer.Controls.Add(_cancelButton);

        _nextButton = MakeButton("Next >", true);
        _nextButton.Bounds = new Rectangle(700, 22, 96, 34);
        _nextButton.Click += NextClick;
        _footer.Controls.Add(_nextButton);

        AcceptButton = _nextButton;
        CancelButton = _cancelButton;
    }

    void ShowPage(int page)
    {
        _page = page;
        _welcomePage.Visible = (page == 0);
        _optionsPage.Visible = (page == 1);
        _optionalPage.Visible = (page == 2);
        _progressPage.Visible = (page == 3);
        _finishPage.Visible = (page == 4);
        Panel active = _welcomePage;
        if (page == 1) active = _optionsPage;
        else if (page == 2) active = _optionalPage;
        else if (page == 3) active = _progressPage;
        else if (page == 4) active = _finishPage;
        active.BringToFront();

        _backButton.Visible = true;
        _backButton.Enabled = false;
        _nextButton.Visible = true;
        _nextButton.Enabled = true;
        _nextButton.Text = "Next >";
        _cancelButton.Visible = true;
        _cancelButton.Enabled = true;

        if (page == 0)
        {
            _footerHint.Text = "Step 1 of 5";
        }
        else if (page == 1)
        {
            _footerHint.Text = "Step 2 of 5";
            _backButton.Enabled = true;
        }
        else if (page == 2)
        {
            _footerHint.Text = "Step 3 of 5";
            _backButton.Enabled = true;
        }
        else if (page == 3)
        {
            _footerHint.Text = "Step 4 of 5";
            _backButton.Visible = false;
            _nextButton.Visible = false;
            _cancelButton.Enabled = false;
        }
        else
        {
            _footerHint.Text = "Step 5 of 5";
            _cancelButton.Visible = false;
            if (_failed)
            {
                _backButton.Visible = true;
                _backButton.Enabled = true;
                _nextButton.Text = "Close";
            }
            else
            {
                _backButton.Visible = false;
                _nextButton.Text = "Finish";
            }
        }
    }

    void BrowseClick(object sender, EventArgs e)
    {
        using (FolderBrowserDialog dlg = new FolderBrowserDialog())
        {
            dlg.Description = "Choose the pi-remote folder";
            dlg.ShowNewFolderButton = true;
            string current = _remoteBox.Text.Trim();
            if (current.Length > 0) dlg.SelectedPath = current;
            if (dlg.ShowDialog(this) == DialogResult.OK) _remoteBox.Text = dlg.SelectedPath;
        }
    }

    void NextClick(object sender, EventArgs e)
    {
        if (_page == 0)
        {
            ShowPage(1);
        }
        else if (_page == 1)
        {
            ShowPage(2);
        }
        else if (_page == 2)
        {
            if (_modelCheck.Checked)
            {
                DialogResult answer = MessageBox.Show(this,
                    "Download the Swift-Qwen4-35B-A3B LiberShift model files now? They are about 30.4 GB and the download can take a long time.",
                    "Appello Harness Setup", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (answer != DialogResult.Yes) return;
            }
            StartInstall();
        }
        else if (_page == 4)
        {
            if (_failed)
            {
                Close();
                return;
            }
            if (_launchCheck.Visible && _launchCheck.Checked) TryLaunch();
            Close();
        }
    }

    void BackClick(object sender, EventArgs e)
    {
        if (_page == 1)
        {
            ShowPage(0);
        }
        else if (_page == 2)
        {
            ShowPage(1);
        }
        else if (_page == 4 && _failed)
        {
            _failed = false;
            ShowPage(2);
        }
    }

    void CancelClick(object sender, EventArgs e)
    {
        Close();
    }

    void StartInstall()
    {
        string remoteDir = _remoteBox.Text.Trim();
        if (remoteDir.Length == 0)
        {
            MessageBox.Show(this, "Please enter a pi-remote folder.", "Appello Harness Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            _remoteBox.Focus();
            return;
        }
        try
        {
            remoteDir = Path.GetFullPath(remoteDir);
        }
        catch
        {
            MessageBox.Show(this, "The pi-remote folder path is not valid.", "Appello Harness Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            _remoteBox.Focus();
            return;
        }
        if (!Path.IsPathRooted(remoteDir))
        {
            MessageBox.Show(this, "Please enter an absolute pi-remote folder path.", "Appello Harness Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            _remoteBox.Focus();
            return;
        }
        if (File.Exists(remoteDir))
        {
            MessageBox.Show(this, "The pi-remote path points to a file, not a folder.", "Appello Harness Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            _remoteBox.Focus();
            return;
        }
        _remoteBox.Text = remoteDir;
        _lastRemoteDir = remoteDir;

        _failed = false;
        _logBox.Clear();
        _progressDetail.Text = "Preparing setup...";
        _progressBar.Style = ProgressBarStyle.Marquee;
        _progressBar.MarqueeAnimationSpeed = 30;
        _progressBar.Value = 0;
        _progressPercent.Text = "...";
        ShowPage(3);
        _installing = true;
        _cancelButton.Enabled = false;
        _backButton.Enabled = false;

        InstallerOptions options = new InstallerOptions();
        options.RemoteDir = remoteDir;
        options.NoNodeInstall = !_nodeCheck.Checked;
        options.DownloadModel = _modelCheck.Checked;
        options.DownloadLlamaCpp = _llamaCheck.Checked;
        options.InstallLauncher = _launcherCheck.Checked;
        _worker.RunWorkerAsync(options);
    }

    void WorkerDoWork(object sender, DoWorkEventArgs e)
    {
        InstallerOptions options = (InstallerOptions)e.Argument;
        InstallResult result = new InstallResult();
        result.RemoteDir = options.RemoteDir;
        StringBuilder log = new StringBuilder();
        Action<string> report = delegate(string line)
        {
            if (line == null) return;
            if (line.StartsWith("APPELLO_PROGRESS|", StringComparison.Ordinal))
            {
                int pct;
                if (int.TryParse(line.Substring("APPELLO_PROGRESS|".Length).Trim(), out pct))
                {
                    if (pct < 0) pct = 0;
                    if (pct > 100) pct = 100;
                    _worker.ReportProgress(1, pct);
                }
                return;
            }
            lock (log) log.AppendLine(line);
            _worker.ReportProgress(0, line);
        };
        try
        {
            string payloadDir = InstallerEngine.PayloadDir;
            InstallerEngine.ExtractPayload(payloadDir, report);
            string root = InstallerEngine.FindPayloadRoot(payloadDir);
            result.ExitCode = InstallerEngine.RunInstallScript(root, options.RemoteDir, options.NoNodeInstall, false, report);
            if (result.ExitCode == 0 && (options.DownloadModel || options.DownloadLlamaCpp || options.InstallLauncher))
            {
                string setup = Path.Combine(options.RemoteDir, @"examples\qwen4-local\setup-qwen4.ps1");
                if (!File.Exists(setup))
                {
                    result.OptionalError = "Qwen4 setup script not found: " + setup;
                    report("WARNING: " + result.OptionalError);
                }
                else
                {
                    report("--- Optional downloads ---");
                    StringBuilder extra = new StringBuilder();
                    if (!options.DownloadModel) extra.Append(" -SkipDownload");
                    if (!options.DownloadLlamaCpp) extra.Append(" -SkipLlamaCpp");
                    if (!options.InstallLauncher) extra.Append(" -SkipLauncher");
                    extra.Append(" -ReportProgress");
                    result.OptionalExitCode = InstallerEngine.RunPowerShell(setup, extra.ToString().Trim(), report);
                    if (result.OptionalExitCode != 0)
                    {
                        result.OptionalError = "Optional downloads exited with code " + result.OptionalExitCode + ".";
                        report("WARNING: " + result.OptionalError);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            result.ExitCode = -1;
            result.Error = ex.Message;
            report("ERROR: " + ex.Message);
        }
        result.Log = log.ToString();
        e.Result = result;
    }

    void WorkerProgressChanged(object sender, ProgressChangedEventArgs e)
    {
        if (e.ProgressPercentage == 1)
        {
            int pct = 0;
            if (e.UserState is int) pct = (int)e.UserState;
            if (pct < 0) pct = 0;
            if (pct > 100) pct = 100;
            if (_progressBar.Style != ProgressBarStyle.Continuous)
            {
                _progressBar.Style = ProgressBarStyle.Continuous;
                _progressBar.MarqueeAnimationSpeed = 0;
            }
            _progressBar.Value = pct;
            _progressPercent.Text = pct + "%";
            _progressPercent.Refresh();
            return;
        }
        string line = e.UserState as string;
        if (line == null) return;
        _logBox.AppendText(line + Environment.NewLine);
        if (line.Trim().Length > 0)
        {
            _progressDetail.Text = line.Trim();
            _progressDetail.Refresh();
        }
        if (line.StartsWith("Downloading ", StringComparison.Ordinal))
        {
            _progressBar.Style = ProgressBarStyle.Continuous;
            _progressBar.MarqueeAnimationSpeed = 0;
            _progressBar.Value = 0;
            _progressPercent.Text = "0%";
        }
    }

    void WorkerCompleted(object sender, RunWorkerCompletedEventArgs e)
    {
        _installing = false;
        InstallResult result = e.Result as InstallResult;
        if (result == null)
        {
            result = new InstallResult();
            result.ExitCode = -1;
            result.Error = e.Error != null ? e.Error.Message : "The installer did not return a result.";
            result.RemoteDir = _lastRemoteDir;
        }
        _progressBar.Style = ProgressBarStyle.Continuous;
        _progressBar.MarqueeAnimationSpeed = 0;

        if (result.ExitCode == 0 && string.IsNullOrEmpty(result.Error))
        {
            _failed = false;
            _finishExe = Path.Combine(result.RemoteDir, @"desktop\AppelloHarness.exe");
            _finishTitle.Text = "Appello Harness is installed";
            if (string.IsNullOrEmpty(result.OptionalError))
            {
                _finishText.Text = "Setup completed successfully. You can launch the desktop app now, or open it later from the Desktop or Start Menu shortcut.";
            }
            else
            {
                _finishText.Text = "Setup installed Appello Harness, but the optional downloads did not finish: " + result.OptionalError + " You can run examples\\qwen4-local\\setup-qwen4.ps1 again later.";
            }
            StringBuilder details = new StringBuilder();
            details.AppendLine("pi runtime: " + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".pi", "agent"));
            details.AppendLine("skills: " + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".agents", "skills"));
            details.AppendLine("pi-remote: " + result.RemoteDir);
            _finishDetails.Text = details.ToString();
            _launchCheck.Visible = true;
            _launchCheck.Checked = true;
        }
        else
        {
            _failed = true;
            ExitCode = result.ExitCode;
            _finishTitle.Text = "Installation failed";
            string message = result.Error;
            if (string.IsNullOrEmpty(message)) message = "The installer exited with code " + result.ExitCode + ".";
            _finishText.Text = "Setup could not complete. " + message;
            _finishDetails.Text = string.IsNullOrEmpty(result.Log) ? _logBox.Text : result.Log;
            _launchCheck.Visible = false;
            _finishExe = null;
        }
        ShowPage(4);
    }

    void TryLaunch()
    {
        try
        {
            if (!string.IsNullOrEmpty(_finishExe) && File.Exists(_finishExe))
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = _finishExe;
                psi.WorkingDirectory = Path.GetDirectoryName(_finishExe);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, "Could not launch Appello Harness: " + ex.Message, "Appello Harness Setup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (_installing)
        {
            e.Cancel = true;
            MessageBox.Show(this, "Installation is in progress. Please wait for it to finish.", "Appello Harness Setup", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (_worker != null) _worker.Dispose();
            if (_logoIcon != null) _logoIcon.Dispose();
            if (_logoImage != null) _logoImage.Dispose();
        }
        base.Dispose(disposing);
    }
}

class BrandHeader : Panel
{
    public BrandHeader()
    {
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        using (LinearGradientBrush brush = new LinearGradientBrush(ClientRectangle, Color.FromArgb(18, 18, 20), Color.FromArgb(29, 30, 41), 0F))
        {
            e.Graphics.FillRectangle(brush, ClientRectangle);
        }
        using (LinearGradientBrush line = new LinearGradientBrush(new Rectangle(0, Height - 3, Width, 3), Color.FromArgb(111, 142, 247), Color.FromArgb(255, 143, 110), 0F))
        {
            e.Graphics.FillRectangle(line, 0, Height - 3, Width, 3);
        }
    }
}
