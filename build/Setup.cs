// The installer's window: a grid of circles that fill in random order as files are written.
// It runs the same installer again in silent mode and watches the bytes arrive.
// Compiled by build/after-pack.cjs with the C# 5 compiler that is part of Windows.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Program {
  [STAThread]
  static int Main(string[] args) {
    // args: the installer, the registry key of an earlier install
    if (args.Length < 2) return 1;
    bool first;
    using (new Mutex(true, "AshlarSetupWindow-" + args[1].Replace('\\', '-'), out first)) {
      if (!first) return 0;
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Application.Run(new SetupWindow(args[0], args[1]));
      return 0;
    }
  }
}

static class Look {
  public static readonly Color Ground = Color.FromArgb(0x14, 0x19, 0x1b), Raised = Color.FromArgb(0x30, 0x3a, 0x3e), Edge = Color.FromArgb(0x3d, 0x49, 0x4e),
    Text = Color.FromArgb(0xe9, 0xee, 0xec), Muted = Color.FromArgb(0xa3, 0xb3, 0xb3), Accent = Color.FromArgb(0xd4, 0xe1, 0x57), OnAccent = Color.FromArgb(0x20, 0x24, 0x0a), Rust = Color.FromArgb(0xf0, 0x9a, 0x7e);
  public static Color Mix(Color a, Color b, double t) {
    t = Math.Max(0, Math.Min(1, t));
    return Color.FromArgb((int)(a.R + (b.R - a.R) * t), (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t));
  }
  public static GraphicsPath Round(RectangleF r, float radius) {
    float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
    var path = new GraphicsPath();
    path.AddArc(r.X, r.Y, d, d, 180, 90); path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
    path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
    path.CloseFigure();
    return path;
  }
}

/// <summary>A real button, so the keyboard and screen readers work, drawn in the launcher's style.</summary>
class FlatButton : Button {
  public bool Primary, Quiet;
  bool over;
  public FlatButton() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); Cursor = Cursors.Hand; }
  protected override void OnMouseEnter(EventArgs e) { over = true; base.OnMouseEnter(e); }
  protected override void OnMouseLeave(EventArgs e) { over = false; base.OnMouseLeave(e); }
  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics;
    g.Clear(Look.Ground);
    g.SmoothingMode = SmoothingMode.AntiAlias;
    float s = DeviceDpi / 96f;
    Color back = Primary ? (over ? Look.Mix(Look.Accent, Color.White, .2) : Look.Accent) : Quiet ? (over ? Look.Raised : Look.Ground) : (over ? Look.Edge : Look.Raised);
    var box = new RectangleF(2.5f * s, 2.5f * s, Width - 5 * s, Height - 5 * s);
    using (var path = Look.Round(box, 6 * s)) using (var brush = new SolidBrush(back)) g.FillPath(brush, path);
    if (Focused && ShowFocusCues) using (var path = Look.Round(new RectangleF(s, s, Width - 2 * s, Height - 2 * s), 7 * s)) using (var pen = new Pen(Look.Text, 1.5f * s)) g.DrawPath(pen, path);
    TextRenderer.DrawText(g, Quiet ? "×" : Text, Font, ClientRectangle, Primary ? Look.OnAccent : Quiet ? Look.Muted : Look.Text, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
  }
}

class SetupWindow : Form {
  const int Columns = 13, Rows = 7, Count = Columns * Rows;
  // Shown in the grid at the end.
  static readonly string[] Check = { ".............", ".........##..", "........##...", "..##...##....", "...##.##.....", "....###......", ".....#......." };
  enum Step { Ready, Installing, Done, Failed }

  readonly string installer, existing, work;
  string folder, message;
  readonly float scale;
  Step step = Step.Ready;
  readonly double[] filledAt = Enumerable.Repeat(-1.0, Count).ToArray(), tint = new double[Count];
  readonly Queue<int> waiting = new Queue<int>();
  readonly Stopwatch clock = Stopwatch.StartNew();
  readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 15 };
  readonly Random random = new Random();
  readonly bool still = !SystemInformation.IsMenuAnimationEnabled && !Animations();
  double measured, shown, lastFill, doneAt = -1;
  int filled;
  bool finished, succeeded;
  readonly Font titleFont, textFont;
  readonly FlatButton install = new FlatButton { Primary = true, Text = "Install" }, change = new FlatButton { Text = "Change folder" }, close = new FlatButton { Quiet = true, Text = "Close" };

  [DllImport("user32.dll")] static extern bool SystemParametersInfo(int action, int param, out bool value, int flags);
  static bool Animations() { bool on; return !SystemParametersInfo(0x1042, 0, out on, 0) || on; }
  [DllImport("user32.dll")] static extern bool ReleaseCapture();
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, int message, IntPtr w, IntPtr l);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

  public SetupWindow(string installer, string key) {
    this.installer = installer;
    work = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "work");
    existing = Installed(key);
    folder = existing ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", Build.Name);
    using (var g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;

    Text = Build.Name + " Setup";
    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    FormBorderStyle = FormBorderStyle.None;
    AutoScaleMode = AutoScaleMode.None;
    StartPosition = FormStartPosition.CenterScreen;
    ClientSize = new Size(S(642), S(512));
    BackColor = Look.Ground;
    DoubleBuffered = true;
    titleFont = new Font("Bahnschrift SemiBold", 30 * scale, GraphicsUnit.Pixel);
    textFont = new Font("Segoe UI", 14 * scale, GraphicsUnit.Pixel);

    if (existing != null) { install.Text = "Update"; change.Visible = false; }
    Place(close, 594, 14, 34, 34); Place(change, 370, 450, 124, 42); Place(install, 498, 450, 104, 42);
    close.Font = new Font("Segoe UI", 20 * scale, GraphicsUnit.Pixel);
    install.Click += delegate { if (step == Step.Done) Launch(); else Start(); };
    change.Click += delegate { Choose(); };
    close.Click += delegate { Close(); };
    AcceptButton = install; ActiveControl = install;
    for (int i = 0; i < Count; i++) tint[i] = random.NextDouble();
    timer.Tick += delegate { Tick(); };
    timer.Start();
  }

  int S(double value) { return (int)Math.Round(value * scale); }
  void Place(Button b, int x, int y, int w, int h) { b.SetBounds(S(x), S(y), S(w), S(h)); b.Font = textFont; Controls.Add(b); }

  protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ClassStyle |= 0x20000; p.Style |= 0x20000; return p; } } // shadow, and minimize from the taskbar
  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    try { int round = 2; DwmSetWindowAttribute(Handle, 33, ref round, 4); } catch { } // rounded corners on Windows 11
  }
  protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); if (e.Button == MouseButtons.Left) { ReleaseCapture(); SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero); } }
  protected override void OnFormClosing(FormClosingEventArgs e) {
    if (step == Step.Installing && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; // half an install helps nobody
    base.OnFormClosing(e);
  }

  static string Installed(string key) {
    foreach (var hive in new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
      try {
        using (var root = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64)) using (var k = root.OpenSubKey(key)) {
          var path = k == null ? null : k.GetValue("InstallLocation") as string;
          if (!string.IsNullOrEmpty(path) && File.Exists(Path.Combine(path, Build.Name + ".exe"))) return path;
        }
      } catch { }
    return null;
  }

  void Choose() {
    using (var dialog = new FolderBrowserDialog { Description = "Choose where to install " + Build.Name, SelectedPath = Path.GetDirectoryName(folder) }) {
      if (dialog.ShowDialog(this) != DialogResult.OK) return;
      // Always a folder of its own: uninstalling removes the whole folder.
      var chosen = dialog.SelectedPath.TrimEnd('\\');
      folder = string.Equals(Path.GetFileName(chosen), Build.Name, StringComparison.OrdinalIgnoreCase) ? chosen : Path.Combine(chosen + "\\", Build.Name);
      step = Step.Ready; message = null;
      Invalidate();
    }
  }

  /// <summary>Why the install cannot start, or null.</summary>
  string Problem() {
    if (existing == null && Directory.Exists(folder) && Directory.EnumerateFileSystemEntries(folder).Any() && !File.Exists(Path.Combine(folder, Build.Name + ".exe"))) return "That folder has other files in it. Choose another.";
    try {
      string temp = Path.GetPathRoot(Path.GetFullPath(work)), target = Path.GetPathRoot(Path.GetFullPath(folder));
      long unpack = Build.Packed + Build.Unpacked, spare = 50L << 20;
      bool same = string.Equals(temp, target, StringComparison.OrdinalIgnoreCase);
      long needTemp = unpack + spare + (same ? Build.Unpacked : 0);
      if (new DriveInfo(temp).AvailableFreeSpace < needTemp) return "Setup needs " + Gigabytes(needTemp) + " free on " + temp;
      if (!same && new DriveInfo(target).AvailableFreeSpace < Build.Unpacked + spare) return "Setup needs " + Gigabytes(Build.Unpacked + spare) + " free on " + target;
    } catch { } // network folders have no drive information
    return null;
  }
  static string Gigabytes(long bytes) { return (bytes / 1073741824.0).ToString("0.0") + " GB"; }

  void Start() {
    message = Problem();
    if (message != null) { step = Step.Failed; Invalidate(); return; }
    var order = Enumerable.Range(0, Count).OrderBy(i => random.Next()).ToList();
    waiting.Clear(); order.ForEach(waiting.Enqueue);
    for (int i = 0; i < Count; i++) filledAt[i] = -1;
    measured = shown = 0; filled = 0; finished = succeeded = false;
    step = Step.Installing;
    install.Visible = change.Visible = close.Visible = false;
    var thread = new Thread(Install) { IsBackground = true };
    thread.Start();
    Invalidate();
  }

  void Install() {
    try {
      Directory.CreateDirectory(work);
      // /D must come last and takes no quotes. An existing install is found by the installer itself.
      var start = new ProcessStartInfo(installer, "/S" + (existing == null ? " /D=" + folder : "")) { UseShellExecute = false };
      start.EnvironmentVariables["TEMP"] = start.EnvironmentVariables["TMP"] = work; // so its files can be measured
      var began = DateTime.UtcNow;
      using (var process = Process.Start(start)) {
        while (!process.WaitForExit(120)) Measure();
        var exe = Path.Combine(folder, Build.Name + ".exe");
        succeeded = process.ExitCode == 0 && File.Exists(exe) && FileVersionInfo.GetVersionInfo(exe).ProductVersion.StartsWith(Build.Version);
      }
    } catch { succeeded = false; }
    try { Directory.Delete(work, true); } catch { }
    finished = true;
  }

  /// <summary>Progress from the bytes on disk: unpacking counts for 60%, copying into place for 40%.</summary>
  void Measure() {
    try {
      var archive = Directory.Exists(work) ? Directory.GetFiles(work, "app-*.7z", SearchOption.AllDirectories).FirstOrDefault() : null;
      if (archive == null) return; // an older version is still being removed
      double packed = new FileInfo(archive).Length / (double)Build.Packed, unpacked = Bytes(Path.Combine(Path.GetDirectoryName(archive), "7z-out")) / (double)Build.Unpacked, copied = Bytes(folder) / (double)Build.Unpacked;
      measured = Math.Max(measured, Math.Min(.99, .1 * Math.Min(1, packed) + .5 * Math.Min(1, unpacked) + .4 * Math.Min(1, copied)));
    } catch { } // files come and go while we look
  }
  static long Bytes(string path) {
    long total = 0;
    if (Directory.Exists(path)) foreach (var file in Directory.EnumerateFiles(path, "*", SearchOption.AllDirectories)) try { total += new FileInfo(file).Length; } catch { }
    return total;
  }

  void Tick() {
    double now = clock.Elapsed.TotalSeconds;
    if (step == Step.Installing) {
      if (finished && !succeeded) {
        step = Step.Failed;
        message = "The install didn’t finish. Close " + Build.Name + " if it’s open, then try again.";
        install.Text = "Try again"; install.Visible = close.Visible = true; change.Visible = existing == null; install.Focus();
      } else {
        double goal = finished ? 1 : measured;
        shown = goal - shown < .002 ? goal : shown + (goal - shown) * .08;
        if (waiting.Count > 0 && filled < Math.Floor(shown * Count + .0001) && now - lastFill > .022) { filledAt[waiting.Dequeue()] = now; filled++; lastFill = now; }
        if (finished && waiting.Count == 0 && now - lastFill > .7) {
          step = Step.Done; doneAt = now;
          install.Text = "Open launcher"; install.SetBounds(S(462), S(450), S(140), S(42));
          install.Visible = close.Visible = true; install.Focus();
        }
      }
    }
    Invalidate();
  }

  void Launch() {
    try { Process.Start(new ProcessStartInfo(Path.Combine(folder, Build.Name + ".exe")) { UseShellExecute = true, WorkingDirectory = folder }); Close(); }
    catch (Exception e) { step = Step.Failed; message = e.Message; }
  }

  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics;
    g.SmoothingMode = SmoothingMode.AntiAlias;
    double now = clock.Elapsed.TotalSeconds;
    TextRenderer.DrawText(g, Build.Name, titleFont, new Point(S(36), S(28)), Look.Text);

    var mouse = PointToClient(Cursor.Position);
    for (int i = 0; i < Count; i++) Circle(g, i, now, mouse);

    var bar = new RectangleF(S(44), S(420), S(554), S(8));
    using (var path = Look.Round(bar, S(4))) using (var brush = new SolidBrush(Look.Raised)) g.FillPath(brush, path);
    double part = step == Step.Done ? 1 : shown;
    if (part > 0) using (var path = Look.Round(new RectangleF(bar.X, bar.Y, Math.Max(bar.Height, (float)(bar.Width * part)), bar.Height), S(4))) using (var brush = new SolidBrush(step == Step.Failed ? Look.Rust : Look.Accent)) g.FillPath(brush, path);

    string text = step == Step.Failed ? message : step == Step.Done ? Build.Name + (existing == null ? " is installed" : " is up to date") : step == Step.Installing ? (measured == 0 && !finished ? "Getting ready" : "Installing " + Build.Version) : existing != null ? "Version " + Build.Version + " is ready to install" : folder;
    int right = step == Step.Installing ? 540 : change.Visible ? 362 : 454;
    var flags = TextFormatFlags.VerticalCenter | (step == Step.Failed ? TextFormatFlags.WordBreak : TextFormatFlags.PathEllipsis | TextFormatFlags.SingleLine) | TextFormatFlags.NoPrefix;
    TextRenderer.DrawText(g, text, textFont, new Rectangle(S(40), S(442), S(right - 40), S(58)), step == Step.Failed ? Look.Rust : Look.Muted, flags);
    if (step == Step.Installing) TextRenderer.DrawText(g, (int)(shown * 100) + "%", textFont, new Rectangle(S(530), S(442), S(72), S(58)), Look.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.Right);
  }

  void Circle(Graphics g, int i, double now, Point mouse) {
    int column = i % Columns, row = i / Columns;
    float x = (57 + column * 44) * scale, y = (106 + row * 44) * scale, radius = 13 * scale;
    // Empty circles: a slow wave passes over them, and they light up near the pointer.
    double wave = still || step == Step.Failed ? 0 : Math.Pow(Math.Max(0, Math.Sin(now * 1.6 - column * .38 - row * .22)), 6) * .45;
    double near = step == Step.Ready ? Math.Max(0, 1 - Math.Sqrt(Math.Pow(mouse.X - x, 2) + Math.Pow(mouse.Y - y, 2)) / (90 * scale)) : 0;
    using (var pen = new Pen(Look.Mix(Look.Edge, Look.Accent, Math.Max(wave, near)), 2.4f * scale)) g.DrawEllipse(pen, x - radius, y - radius, radius * 2, radius * 2);
    if (filledAt[i] < 0) return;

    double t = still ? 1 : Math.Min(1, (now - filledAt[i]) / .45), back = t - 1, grow = 1 + 2.7 * back * back * back + 1.7 * back * back; // overshoots a little
    var color = Look.Mix(Look.Mix(Look.Accent, Color.White, .75), Look.Mix(Look.Accent, Look.Ground, tint[i] * .3), t);
    if (step == Step.Failed) color = Look.Mix(color, Look.Edge, .7);
    if (doneAt >= 0) {
      double turn = still ? 1 : Math.Max(0, Math.Min(1, (now - doneAt - column * .045) / .35));
      bool mark = Check[row][column] == '#';
      color = Look.Mix(color, mark ? Look.Accent : Look.Raised, turn);
      grow *= mark ? 1 + .18 * turn + .22 * Math.Sin(turn * Math.PI) : 1 - .45 * turn;
    }
    float r = (float)((radius + 1.2 * scale) * Math.Max(0, grow));
    using (var brush = new SolidBrush(color)) g.FillEllipse(brush, x - r, y - r, r * 2, r * 2);
  }
}
