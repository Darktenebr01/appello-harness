using System.Drawing;

namespace AppelloHarness.Desktop;

internal sealed class UpdateDownloadForm : Form
{
    private readonly UpdateCheckResult _result;
    private readonly CancellationTokenSource _cts = new();
    private readonly Label _heading = new();
    private readonly Label _status = new();
    private readonly ProgressBar _bar = new();
    private readonly Button _cancel = new();
    private bool _finished;

    public string? InstallerPath { get; private set; }

    public UpdateDownloadForm(UpdateCheckResult result)
    {
        _result = result;
        Text = "Appello Harness Update";
        ClientSize = new Size(480, 156);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterParent;
        MinimizeBox = false;
        MaximizeBox = false;
        ShowInTaskbar = false;
        BackColor = Color.FromArgb(24, 24, 26);
        ForeColor = Color.FromArgb(232, 232, 237);
        Font = new Font("Segoe UI", 9.5f, FontStyle.Regular, GraphicsUnit.Point);

        _heading.AutoSize = true;
        _heading.Text = "Downloading Appello Harness " + result.LatestVersion;
        _heading.Font = new Font("Segoe UI", 12f, FontStyle.Bold, GraphicsUnit.Point);
        _heading.Location = new Point(24, 22);

        _status.AutoSize = true;
        _status.Text = "Preparing download...";
        _status.ForeColor = Color.FromArgb(178, 180, 190);
        _status.Location = new Point(24, 58);

        _bar.Location = new Point(24, 86);
        _bar.Size = new Size(432, 18);
        _bar.Style = ProgressBarStyle.Marquee;
        _bar.Maximum = 100;

        _cancel.Text = "Cancel";
        _cancel.Location = new Point(384, 116);
        _cancel.Size = new Size(72, 26);
        _cancel.BackColor = Color.FromArgb(45, 45, 52);
        _cancel.ForeColor = Color.FromArgb(232, 232, 237);
        _cancel.FlatStyle = FlatStyle.Flat;
        _cancel.FlatAppearance.BorderColor = Color.FromArgb(70, 70, 80);
        _cancel.Click += (_, _) =>
        {
            _cancel.Enabled = false;
            _status.Text = "Cancelling...";
            _cts.Cancel();
        };

        Controls.Add(_heading);
        Controls.Add(_status);
        Controls.Add(_bar);
        Controls.Add(_cancel);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            var progress = new Progress<UpdateProgress>(ShowProgress);
            InstallerPath = await UpdateDownloader.DownloadAndVerifyAsync(_result, progress, _cts.Token);
            _finished = true;
            DialogResult = DialogResult.OK;
            Close();
        }
        catch (OperationCanceledException)
        {
            Finish(DialogResult.Cancel);
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            MessageBox.Show(
                this,
                "The update could not be downloaded.\r\n\r\n" + ex.Message,
                "Appello Harness",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning);
            Finish(DialogResult.Abort);
        }
    }

    private void ShowProgress(UpdateProgress progress)
    {
        if (IsDisposed || _finished) return;
        if (progress.Phase == "Verifying")
        {
            _status.Text = "Verifying update...";
            return;
        }
        if (progress.Phase == "Ready")
        {
            _status.Text = "Update ready. Installing...";
            return;
        }
        if (progress.Total is > 0)
        {
            var percent = (int)Math.Clamp(progress.Bytes * 100 / progress.Total.Value, 0, 100);
            _bar.Style = ProgressBarStyle.Continuous;
            _bar.Value = percent;
            _status.Text = string.Format(
                "Downloading... {0}%  ({1:0.0} / {2:0.0} MB)",
                percent,
                progress.Bytes / 1048576.0,
                progress.Total.Value / 1048576.0);
        }
    }

    private void Finish(DialogResult result)
    {
        if (_finished || IsDisposed) return;
        _finished = true;
        DialogResult = result;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!_finished) _cts.Cancel();
        base.OnFormClosing(e);
    }
}
