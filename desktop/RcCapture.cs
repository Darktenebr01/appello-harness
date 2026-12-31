using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace AppelloHarness.Desktop;

/// <summary>
/// Captures one monitor as a base64 JPEG/PNG for the rc_screen_capture tool.
/// The process is per-monitor-v2 DPI aware (see Program.Main), so Screen.Bounds
/// and the returned cursor position are native physical pixels.
/// </summary>
internal static class RcCapture
{
    private const int DefaultQuality = 85;

    /// <summary>
    /// Grabs monitor <paramref name="monitor"/> (index into the primary-first
    /// monitor list) and returns the data payload the bridge forwards to the tool.
    /// </summary>
    public static Dictionary<string, object?> Capture(int monitor, string? format, int quality, int downscale)
    {
        var screens = Screen.AllScreens
            .OrderByDescending(screen => screen.Primary)
            .ThenBy(screen => screen.Bounds.X)
            .ToArray();
        if (screens.Length == 0) throw new InvalidOperationException("no_screens");

        var index = monitor;
        if (index < 0 || index >= screens.Length) index = 0;
        var bounds = screens[index].Bounds;

        using var full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb);
        using (var graphics = Graphics.FromImage(full))
        {
            graphics.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, bounds.Size, CopyPixelOperation.SourceCopy);
        }

        var divisor = Math.Clamp(downscale <= 0 ? 1 : downscale, 1, 8);
        Bitmap image = full;
        Bitmap? scaled = null;
        try
        {
            if (divisor > 1)
            {
                var width = Math.Max(1, bounds.Width / divisor);
                var height = Math.Max(1, bounds.Height / divisor);
                scaled = new Bitmap(width, height, PixelFormat.Format24bppRgb);
                using (var graphics = Graphics.FromImage(scaled))
                {
                    graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    graphics.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
                    graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.HighQuality;
                    graphics.DrawImage(full, 0, 0, width, height);
                }
                image = scaled;
            }

            var png = string.Equals(format, "png", StringComparison.OrdinalIgnoreCase);
            string mimeType;
            string base64;
            using (var stream = new MemoryStream())
            {
                if (png)
                {
                    image.Save(stream, ImageFormat.Png);
                    mimeType = "image/png";
                }
                else
                {
                    SaveJpeg(image, stream, quality);
                    mimeType = "image/jpeg";
                }
                base64 = Convert.ToBase64String(stream.ToArray());
            }

            var cursorX = 0;
            var cursorY = 0;
            if (RcWin32.GetCursorPos(out var point))
            {
                cursorX = point.X;
                cursorY = point.Y;
            }

            var monitors = new List<Dictionary<string, object?>>(screens.Length);
            for (var i = 0; i < screens.Length; i++)
            {
                var screen = screens[i];
                monitors.Add(new Dictionary<string, object?>
                {
                    ["index"] = i,
                    ["x"] = screen.Bounds.X,
                    ["y"] = screen.Bounds.Y,
                    ["width"] = screen.Bounds.Width,
                    ["height"] = screen.Bounds.Height,
                    ["primary"] = screen.Primary,
                });
            }

            return new Dictionary<string, object?>
            {
                ["image"] = base64,
                ["mimeType"] = mimeType,
                ["width"] = image.Width,
                ["height"] = image.Height,
                ["screenWidth"] = bounds.Width,
                ["screenHeight"] = bounds.Height,
                ["scale"] = 1,
                ["monitor"] = index,
                ["monitors"] = monitors,
                ["cursor"] = new Dictionary<string, object?>
                {
                    ["x"] = cursorX,
                    ["y"] = cursorY,
                },
            };
        }
        finally
        {
            scaled?.Dispose();
        }
    }

    private static void SaveJpeg(Image image, Stream stream, int quality)
    {
        var codec = ImageCodecInfo.GetImageEncoders()
            .FirstOrDefault(encoder => string.Equals(encoder.MimeType, "image/jpeg", StringComparison.OrdinalIgnoreCase));
        if (codec is null)
        {
            image.Save(stream, ImageFormat.Jpeg);
            return;
        }
        var level = Math.Clamp(quality <= 0 ? DefaultQuality : quality, 10, 100);
        using var parameters = new EncoderParameters(1);
        parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)level);
        image.Save(stream, codec, parameters);
    }
}
