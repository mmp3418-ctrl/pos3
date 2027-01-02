// Local print agent for كافيه 7070. Listens on 127.0.0.1:9100 and prints through the printers installed in Windows.
// Kept to C# 5 so install.cmd can build it with the compiler that ships with Windows.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("Cafe 7070 Print Agent")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace Cafe7070
{
    static class Program
    {
        public const int Port = 9100;
        const string Title = "وكيل طباعة كافيه 7070";

        [STAThread]
        static void Main(string[] args)
        {
            bool first;
            using (new Mutex(true, "Cafe7070PrintAgent", out first))
            {
                if (!first)
                {
                    return;
                }
                Application.EnableVisualStyles();
                var listener = new TcpListener(IPAddress.Loopback, Port);
                try
                {
                    listener.Start();
                }
                catch (SocketException)
                {
                    Show("المنفذ " + Port + " يستخدمه برنامج آخر على هذا الجهاز، لذلك لم يعمل وكيل الطباعة.", MessageBoxIcon.Error);
                    return;
                }
                Application.Run(new Tray(listener, args.Contains("--installed")));
            }
        }

        public static DialogResult Show(string text, MessageBoxIcon icon, MessageBoxButtons buttons = MessageBoxButtons.OK)
        {
            using (var owner = new Form { TopMost = true, ShowInTaskbar = false, Opacity = 0, FormBorderStyle = FormBorderStyle.None, Size = new Size(1, 1), StartPosition = FormStartPosition.CenterScreen })
            {
                owner.Show();
                // "No" is the default button: a barcode scanner types Enter.
                var standard = buttons == MessageBoxButtons.OK ? MessageBoxDefaultButton.Button1 : MessageBoxDefaultButton.Button2;
                return MessageBox.Show(owner, text, Title, buttons, icon, standard, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            }
        }
    }

    sealed class Tray : ApplicationContext
    {
        readonly NotifyIcon icon;

        public Tray(TcpListener listener, bool justInstalled)
        {
            var menu = new ContextMenuStrip { RightToLeft = RightToLeft.Yes };
            menu.Items.Add(new ToolStripMenuItem("وكيل الطباعة يعمل") { Enabled = false });
            menu.Items.Add("إيقاف الوكيل", null, delegate
            {
                icon.Visible = false;
                listener.Stop();
                ExitThread();
            });
            icon = new NotifyIcon { Icon = DrawIcon(), Text = "وكيل طباعة كافيه 7070", ContextMenuStrip = menu, Visible = true };
            var ui = new Control();
            ui.CreateControl();
            var handle = ui.Handle; // Creates the window now, so other threads can post to it.
            var server = new Server(listener, new Origins(ui));
            new Thread(server.Run) { IsBackground = true }.Start();
            if (justInstalled)
            {
                ui.BeginInvoke((Action)(() => Program.Show(
                    "تم تثبيت وكيل الطباعة، وسيعمل تلقائياً مع ويندوز.\n\nافتح النظام ثم الإعدادات ← الطابعات والربط، واضغط «تحديث الطابعات المتصلة» واختر الطابعة.",
                    MessageBoxIcon.Information)));
            }
        }

        static Icon DrawIcon()
        {
            using (var bitmap = new Bitmap(32, 32))
            using (var g = Graphics.FromImage(bitmap))
            using (var font = new Font("Tahoma", 17, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.Clear(Color.FromArgb(15, 23, 42));
                g.DrawString("70", font, Brushes.White, new RectangleF(0, 0, 32, 32), format);
                return Icon.FromHandle(bitmap.GetHicon());
            }
        }
    }

    /// <summary>Websites allowed to use the agent. Anything else could print or open the cash drawer from any open tab.</summary>
    sealed class Origins
    {
        static readonly string File = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "allowed-sites.txt");
        readonly HashSet<string> allowed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string, DateTime> refused = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
        readonly HashSet<string> asking = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        readonly Control ui;

        public Origins(Control ui)
        {
            this.ui = ui;
            if (System.IO.File.Exists(File))
            {
                allowed.UnionWith(System.IO.File.ReadAllLines(File).Select(line => line.Trim()).Where(line => line.Length > 0));
            }
        }

        /// <summary>False for an unknown site. The question appears on screen and the site works on its next request.</summary>
        public bool Check(string origin)
        {
            Uri uri;
            if (!Uri.TryCreate(origin, UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https"))
            {
                return false;
            }
            if (uri.Host == "localhost" || uri.Host == "127.0.0.1")
            {
                return true;
            }
            lock (allowed)
            {
                DateTime until;
                if (allowed.Contains(origin))
                {
                    return true;
                }
                if (asking.Count > 0 || (refused.TryGetValue(origin, out until) && until > DateTime.UtcNow))
                {
                    return false;
                }
                asking.Add(origin);
            }
            ui.BeginInvoke((Action)(() => Ask(origin)));
            return false;
        }

        void Ask(string origin)
        {
            var yes = Program.Show(
                "يريد هذا الموقع الطباعة على هذا الجهاز:\n\n" + origin + "\n\nاختر «نعم» فقط إذا كان هذا هو موقع كافيه 7070.",
                MessageBoxIcon.Question, MessageBoxButtons.YesNo) == DialogResult.Yes;
            lock (allowed)
            {
                asking.Remove(origin);
                if (yes)
                {
                    allowed.Add(origin);
                    System.IO.File.WriteAllLines(File, allowed);
                }
                else
                {
                    refused[origin] = DateTime.UtcNow.AddMinutes(5);
                }
            }
        }
    }

    sealed class HttpError : Exception
    {
        public readonly int Status;

        public HttpError(int status, string message) : base(message)
        {
            Status = status;
        }
    }

    sealed class Server
    {
        const int MaxHeader = 16 * 1024;
        const int MaxBody = 1024 * 1024;
        readonly TcpListener listener;
        readonly Origins origins;
        readonly object printing = new object();

        public Server(TcpListener listener, Origins origins)
        {
            this.listener = listener;
            this.origins = origins;
        }

        public void Run()
        {
            while (true)
            {
                TcpClient client;
                try
                {
                    client = listener.AcceptTcpClient();
                }
                catch (SocketException)
                {
                    return; // The listener was stopped from the tray menu.
                }
                catch (InvalidOperationException)
                {
                    return;
                }
                ThreadPool.QueueUserWorkItem(delegate { Serve(client); });
            }
        }

        void Serve(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 5000;
                    client.SendTimeout = 5000;
                    var stream = client.GetStream();
                    Handle(stream);
                    // Closing with unread data resets the connection before the browser reads the answer.
                    client.Client.Shutdown(SocketShutdown.Send);
                    client.ReceiveTimeout = 1000;
                    var rest = new byte[8192];
                    for (var total = 0; total < MaxBody;)
                    {
                        var count = stream.Read(rest, 0, rest.Length);
                        if (count == 0)
                        {
                            break;
                        }
                        total += count;
                    }
                }
                catch (SocketException)
                {
                    // Same as below: the other side is gone.
                }
                catch (IOException)
                {
                    // The browser closed the connection or sent nothing. There is nobody left to answer.
                }
            }
        }

        void Handle(Stream stream)
        {
            string method, path, body;
            Dictionary<string, string> headers;
            string origin = null;
            try
            {
                Read(stream, out method, out path, out headers, out body);
                string host;
                headers.TryGetValue("host", out host);
                if (host != "127.0.0.1:" + Program.Port && host != "localhost:" + Program.Port)
                {
                    throw new HttpError(403, "عنوان غير مسموح.");
                }
                if (headers.TryGetValue("origin", out origin) && !origins.Check(origin))
                {
                    origin = null;
                    throw new HttpError(403, "هذا الموقع غير مسموح له بالطباعة على هذا الجهاز.");
                }
                if (method == "OPTIONS")
                {
                    Reply(stream, 204, null, origin);
                    return;
                }
                Reply(stream, 200, Route(method, path, body), origin);
            }
            catch (HttpError error)
            {
                Reply(stream, error.Status, new { ok = false, error = error.Message }, origin);
            }
            catch (IOException)
            {
                throw;
            }
            catch (Exception error)
            {
                Reply(stream, 500, new { ok = false, error = "تعذرت الطباعة: " + error.Message }, origin);
            }
        }

        object Route(string method, string path, string body)
        {
            if (method == "GET" && path == "/health")
            {
                return new { ok = true, name = "cafe7070-print-agent", version = "1.0.0" };
            }
            if (method == "GET" && path == "/printers")
            {
                return WindowsPrinters.List().Select(p => new { name = p.Name, transport = p.Transport, port = p.Port, isDefault = p.IsDefault, status = p.Status });
            }
            if (method == "POST" && path == "/print")
            {
                var job = Job.Parse(body);
                lock (printing)
                {
                    job.Print();
                }
                return new { ok = true };
            }
            throw new HttpError(404, "المسار غير موجود.");
        }

        static void Read(Stream stream, out string method, out string path, out Dictionary<string, string> headers, out string body)
        {
            var head = new List<byte>();
            while (head.Count < 4 || head[head.Count - 1] != '\n' || head[head.Count - 2] != '\r' || head[head.Count - 3] != '\n' || head[head.Count - 4] != '\r')
            {
                var value = stream.ReadByte();
                if (value < 0)
                {
                    throw new EndOfStreamException();
                }
                head.Add((byte)value);
                if (head.Count > MaxHeader)
                {
                    throw new HttpError(431, "الطلب أكبر من المسموح.");
                }
            }
            var lines = Encoding.ASCII.GetString(head.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries);
            var request = lines.Length > 0 ? lines[0].Split(' ') : new string[0];
            if (request.Length != 3)
            {
                throw new HttpError(400, "طلب غير صالح.");
            }
            method = request[0];
            path = request[1].Split('?')[0];
            headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var line in lines.Skip(1))
            {
                var colon = line.IndexOf(':');
                if (colon > 0)
                {
                    headers[line.Substring(0, colon).Trim()] = line.Substring(colon + 1).Trim();
                }
            }
            if (headers.ContainsKey("transfer-encoding"))
            {
                throw new HttpError(411, "حجم الطلب غير محدد.");
            }
            string raw;
            var length = 0;
            if (headers.TryGetValue("content-length", out raw) && (!int.TryParse(raw, out length) || length < 0 || length > MaxBody))
            {
                throw new HttpError(413, "الطلب أكبر من المسموح.");
            }
            var bytes = new byte[length];
            for (var read = 0; read < length;)
            {
                var count = stream.Read(bytes, read, length - read);
                if (count == 0)
                {
                    throw new EndOfStreamException();
                }
                read += count;
            }
            body = Encoding.UTF8.GetString(bytes);
        }

        static void Reply(Stream stream, int status, object content, string origin)
        {
            var body = content == null ? new byte[0] : Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(content));
            var head = new StringBuilder();
            head.Append("HTTP/1.1 ").Append(status).Append(status < 300 ? " OK" : " Error").Append("\r\n");
            head.Append("Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nVary: Origin\r\nConnection: close\r\n");
            head.Append("Content-Length: ").Append(body.Length).Append("\r\n");
            if (origin != null)
            {
                head.Append("Access-Control-Allow-Origin: ").Append(origin).Append("\r\n");
                head.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\n");
                head.Append("Access-Control-Allow-Private-Network: true\r\n");
            }
            head.Append("\r\n");
            var bytes = Encoding.ASCII.GetBytes(head.ToString()).Concat(body).ToArray();
            stream.Write(bytes, 0, bytes.Length);
        }
    }

    sealed class Job
    {
        WindowsPrinter printer;
        int paperMm;
        int copies;
        bool autoCut;
        bool openDrawer;
        bool isReceipt;
        string text;

        public static Job Parse(string body)
        {
            Dictionary<string, object> data;
            try
            {
                data = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 }.Deserialize<Dictionary<string, object>>(body);
            }
            catch (ArgumentException)
            {
                data = null;
            }
            catch (InvalidOperationException)
            {
                data = null;
            }
            if (data == null)
            {
                throw new HttpError(400, "المهمة ليست JSON صالحاً.");
            }
            var name = Value(data, "printerName") as string;
            if (string.IsNullOrWhiteSpace(name))
            {
                throw new HttpError(400, "لم تُحدد طابعة. اخترها من الإعدادات ← الطابعات والربط.");
            }
            var receipt = Value(data, "receipt") as Dictionary<string, object>;
            var text = receipt == null ? null : Value(receipt, "text") as string;
            if (string.IsNullOrWhiteSpace(text) || text.Length > 20000)
            {
                throw new HttpError(400, "نص الإيصال مفقود.");
            }
            var printer = WindowsPrinters.List().FirstOrDefault(p => string.Equals(p.Name, name.Trim(), StringComparison.OrdinalIgnoreCase));
            if (printer == null)
            {
                throw new HttpError(404, "الطابعة «" + name.Trim() + "» غير مثبتة على هذا الجهاز.");
            }
            if (printer.Status == "offline")
            {
                // Windows would hold the job and print old receipts later, all at once.
                throw new HttpError(409, "الطابعة «" + printer.Name + "» غير متصلة. تحقق من تشغيلها ومن الكابل أو البلوتوث.");
            }
            var copies = Value(data, "copies") as int? ?? 1;
            return new Job
            {
                printer = printer,
                paperMm = (Value(data, "paperMm") as int?) == 58 ? 58 : 80,
                copies = Math.Max(1, Math.Min(3, copies)),
                autoCut = (Value(data, "autoCut") as bool?) != false,
                openDrawer = (Value(data, "openDrawer") as bool?) == true,
                isReceipt = Value(receipt, "sale") != null,
                text = text,
            };
        }

        static object Value(Dictionary<string, object> data, string key)
        {
            object value;
            return data.TryGetValue(key, out value) ? value : null;
        }

        public void Print()
        {
            using (var image = ReceiptImage.Draw(text, paperMm == 58 ? 384 : 576))
            {
                if (isReceipt && printer.SpeaksEscPos())
                {
                    Spooler.SendRaw(printer.Name, EscPos.Build(image, copies, autoCut, openDrawer), null);
                }
                else
                {
                    Spooler.PrintImage(printer.Name, image, copies, null);
                }
            }
        }
    }

    /// <summary>Lays out the receipt text in black and white. Drawing it as an image keeps Arabic joined on any printer.</summary>
    static class ReceiptImage
    {
        static readonly Regex Total = new Regex(@"^(\S+) (-?\d[\d.,]*(?: \S+)?)$");
        static readonly Regex Arabic = new Regex(@"[\u0590-\u08FF\uFB1D-\uFEFC]");

        public static Bitmap Draw(string text, int width)
        {
            var lines = text.Replace("\r", "").Split('\n').Select(line => line.Trim()).Where(line => line.Length > 0).ToList();
            using (var tall = new Bitmap(width, 200 + lines.Sum(line => 60 * (2 + line.Length / 12)), PixelFormat.Format24bppRgb))
            {
                int height;
                using (var g = Graphics.FromImage(tall))
                {
                    g.Clear(Color.White);
                    g.TextRenderingHint = TextRenderingHint.SingleBitPerPixelGridFit;
                    height = Layout(g, lines, width);
                }
                return tall.Clone(new Rectangle(0, 0, width, Math.Min(height, tall.Height)), PixelFormat.Format24bppRgb);
            }
        }

        static int Layout(Graphics g, List<string> lines, int width)
        {
            var size = width < 500 ? 23 : 27;
            var lastRule = lines.FindLastIndex(IsRule);
            var rules = 0;
            float y = 8;
            using (var normal = new Font("Tahoma", size, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var bold = new Font("Tahoma", size * 1.15f, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var title = new Font("Tahoma", size * 1.5f, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var dashes = new Pen(Color.Black, 2) { DashStyle = DashStyle.Dash })
            {
                for (var i = 0; i < lines.Count; i++)
                {
                    var line = lines[i];
                    if (IsRule(line))
                    {
                        rules++;
                        g.DrawLine(dashes, 0, y + 8, width, y + 8);
                        y += 18;
                        continue;
                    }
                    var columns = Regex.Split(line, @"\s{3,}");
                    var total = Total.Match(line);
                    if (columns.Length == 2)
                    {
                        y += Pair(g, columns[0], columns[1], normal, y, width);
                    }
                    else if (lastRule >= 0 && i > lastRule && total.Success)
                    {
                        // The last amount is the net total.
                        var net = !lines.Skip(i + 1).Any(next => Total.IsMatch(next));
                        y += Pair(g, total.Groups[1].Value, total.Groups[2].Value, net ? bold : normal, y, width);
                    }
                    else
                    {
                        var centered = rules == 0 || i > lastRule;
                        y += Text(g, line, i == 0 ? title : normal, centered ? StringAlignment.Center : StringAlignment.Far, 0, y, width);
                    }
                }
            }
            return (int)Math.Ceiling(y) + 8;
        }

        static bool IsRule(string line)
        {
            return line.Length >= 4 && line.All(c => c == '-');
        }

        static float Pair(Graphics g, string right, string left, Font font, float y, int width)
        {
            var leftWidth = (float)Math.Ceiling(g.MeasureString(left, font).Width) + 4;
            return Math.Max(
                Text(g, left, font, StringAlignment.Near, 0, y, leftWidth),
                Text(g, right, font, StringAlignment.Far, leftWidth, y, width - leftWidth));
        }

        /// <summary>`align` is physical: Near is the left edge of the paper and Far is the right edge.</summary>
        static float Text(Graphics g, string text, Font font, StringAlignment align, float x, float y, float width)
        {
            using (var format = new StringFormat())
            {
                // Text without Arabic stays left-to-right, otherwise "1 x 6.500" is reordered.
                var rtl = Arabic.IsMatch(text);
                format.FormatFlags = rtl ? StringFormatFlags.DirectionRightToLeft : 0;
                format.Alignment = align == StringAlignment.Center || !rtl
                    ? align
                    : align == StringAlignment.Far ? StringAlignment.Near : StringAlignment.Far;
                var height = (float)Math.Ceiling(g.MeasureString(text, font, new SizeF(width, 10000), format).Height);
                g.DrawString(text, font, Brushes.Black, new RectangleF(x, y, width, height + 2), format);
                return height + 2;
            }
        }
    }

    static class EscPos
    {
        const int BandRows = 200;

        public static byte[] Build(Bitmap image, int copies, bool autoCut, bool openDrawer)
        {
            var raster = Raster(image);
            var bytes = new List<byte> { 0x1B, 0x40 };
            if (openDrawer)
            {
                bytes.AddRange(new byte[] { 0x1B, 0x70, 0x00, 0x19, 0xFA });
            }
            for (var copy = 0; copy < copies; copy++)
            {
                bytes.AddRange(raster);
                // GS V 66 feeds the paper to the cutter by itself.
                bytes.AddRange(autoCut ? new byte[] { 0x1D, 0x56, 0x42, 0x00 } : new byte[] { 0x1B, 0x64, 0x05 });
            }
            return bytes.ToArray();
        }

        static byte[] Raster(Bitmap image)
        {
            var columns = image.Width / 8;
            var output = new MemoryStream();
            var data = image.LockBits(new Rectangle(0, 0, image.Width, image.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                var row = new byte[data.Stride];
                for (var y = 0; y < image.Height; y++)
                {
                    if (y % BandRows == 0)
                    {
                        var rows = Math.Min(BandRows, image.Height - y);
                        output.Write(new byte[] { 0x1D, 0x76, 0x30, 0x00, (byte)columns, 0x00, (byte)rows, 0x00 }, 0, 8);
                    }
                    Marshal.Copy(data.Scan0 + y * data.Stride, row, 0, row.Length);
                    for (var column = 0; column < columns; column++)
                    {
                        var value = 0;
                        for (var bit = 0; bit < 8; bit++)
                        {
                            value = (value << 1) | (row[(column * 8 + bit) * 3] < 128 ? 1 : 0);
                        }
                        output.WriteByte((byte)value);
                    }
                }
            }
            finally
            {
                image.UnlockBits(data);
            }
            return output.ToArray();
        }
    }

    sealed class WindowsPrinter
    {
        public string Name, Port, Driver, Transport, Status;
        public bool IsDefault;

        /// <summary>Label and office printers do not understand receipt commands, so they print through their own driver.</summary>
        public bool SpeaksEscPos()
        {
            var name = Name + " " + Driver;
            if (Transport == "virtual" || Regex.IsMatch(name, @"xp-?[2-4]\d\d|label|zebra|zdesigner|\btsc\b", RegexOptions.IgnoreCase))
            {
                return false;
            }
            if (Regex.IsMatch(name, @"xprinter|xp-?\d|\bpos|thermal|receipt|80mm|58mm|tm-t|generic / text only", RegexOptions.IgnoreCase))
            {
                return true;
            }
            var paper = new PrinterSettings { PrinterName = Name }.DefaultPageSettings.PaperSize;
            return paper.Width > 0 && paper.Width <= 450; // Hundredths of an inch, about 114mm.
        }
    }

    static class WindowsPrinters
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct PrinterInfo2
        {
            public string ServerName, PrinterName, ShareName, PortName, DriverName, Comment, Location;
            public IntPtr DevMode;
            public string SepFile, PrintProcessor, Datatype, Parameters;
            public IntPtr SecurityDescriptor;
            public uint Attributes, Priority, DefaultPriority, StartTime, UntilTime, Status, Jobs, AveragePPM;
        }

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool EnumPrinters(uint flags, string name, uint level, IntPtr buffer, uint size, out uint needed, out uint count);

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool GetDefaultPrinter(StringBuilder name, ref int size);

        public static List<WindowsPrinter> List()
        {
            const uint LocalAndConnections = 0x2 | 0x4;
            uint needed, count;
            EnumPrinters(LocalAndConnections, null, 2, IntPtr.Zero, 0, out needed, out count);
            var list = new List<WindowsPrinter>();
            if (needed == 0)
            {
                return list;
            }
            var buffer = Marshal.AllocHGlobal((int)needed);
            try
            {
                if (!EnumPrinters(LocalAndConnections, null, 2, buffer, needed, out needed, out count))
                {
                    throw new System.ComponentModel.Win32Exception();
                }
                var size = 256;
                var standard = new StringBuilder(size);
                var defaultName = GetDefaultPrinter(standard, ref size) ? standard.ToString() : "";
                var bluetoothPorts = BluetoothPorts();
                for (var i = 0; i < count; i++)
                {
                    var info = (PrinterInfo2)Marshal.PtrToStructure(buffer + i * Marshal.SizeOf(typeof(PrinterInfo2)), typeof(PrinterInfo2));
                    var port = info.PortName ?? "";
                    list.Add(new WindowsPrinter
                    {
                        Name = info.PrinterName,
                        Port = port,
                        Driver = info.DriverName ?? "",
                        IsDefault = info.PrinterName == defaultName,
                        Transport = TransportOf(port, info.Attributes, bluetoothPorts),
                        Status = StatusOf(info.Status, info.Attributes),
                    });
                }
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
            return list;
        }

        static string TransportOf(string port, uint attributes, HashSet<string> bluetoothPorts)
        {
            if (Regex.IsMatch(port, @"^BTH|bluetooth", RegexOptions.IgnoreCase) || bluetoothPorts.Contains(port.TrimEnd(':')))
            {
                return "bluetooth";
            }
            if (Regex.IsMatch(port, @"USB|^DOT4", RegexOptions.IgnoreCase))
            {
                return "usb";
            }
            if (Regex.IsMatch(port, @"^(PORTPROMPT|SHRFAX|NUL|FILE|XPSPort)", RegexOptions.IgnoreCase))
            {
                return "virtual";
            }
            const uint Network = 0x10;
            return (attributes & Network) != 0 || Regex.IsMatch(port, @"^(WSD|IP_|TCP|\\\\)|\d{1,3}(\.\d{1,3}){3}", RegexOptions.IgnoreCase)
                ? "network"
                : "unknown";
        }

        /// <summary>Paired Bluetooth printers often use a COM port. Windows lists which COM ports belong to Bluetooth.</summary>
        static HashSet<string> BluetoothPorts()
        {
            var ports = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DEVICEMAP\SERIALCOMM"))
            {
                if (key != null)
                {
                    ports.UnionWith(key.GetValueNames()
                        .Where(name => name.IndexOf("Bth", StringComparison.OrdinalIgnoreCase) >= 0)
                        .Select(name => Convert.ToString(key.GetValue(name))));
                }
            }
            return ports;
        }

        static string StatusOf(uint status, uint attributes)
        {
            const uint WorkOffline = 0x400;
            if ((attributes & WorkOffline) != 0 || (status & (0x80 | 0x1000)) != 0)
            {
                return "offline";
            }
            if ((status & 0x10) != 0)
            {
                return "paper out";
            }
            if ((status & (0x2 | 0x8 | 0x400000)) != 0)
            {
                return "error"; // Error, paper jam or open cover.
            }
            if ((status & 0x1) != 0)
            {
                return "paused";
            }
            return (status & 0x400) != 0 ? "printing" : "ready";
        }
    }

    static class Spooler
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct DocInfo
        {
            public string DocName, OutputFile, DataType;
        }

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults);

        [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern int StartDocPrinter(IntPtr printer, int level, ref DocInfo info);

        [DllImport("winspool.drv", SetLastError = true)]
        static extern bool StartPagePrinter(IntPtr printer);

        [DllImport("winspool.drv", SetLastError = true)]
        static extern bool WritePrinter(IntPtr printer, byte[] bytes, int count, out int written);

        [DllImport("winspool.drv", SetLastError = true)]
        static extern bool EndPagePrinter(IntPtr printer);

        [DllImport("winspool.drv", SetLastError = true)]
        static extern bool EndDocPrinter(IntPtr printer);

        [DllImport("winspool.drv", SetLastError = true)]
        static extern bool ClosePrinter(IntPtr printer);

        /// <summary>Sends printer commands past the driver. `outputFile` is null except when testing.</summary>
        public static void SendRaw(string name, byte[] bytes, string outputFile)
        {
            IntPtr printer;
            Require(OpenPrinter(name, out printer, IntPtr.Zero));
            try
            {
                var info = new DocInfo { DocName = "Cafe 7070", OutputFile = outputFile, DataType = "RAW" };
                Require(StartDocPrinter(printer, 1, ref info) != 0);
                try
                {
                    int written;
                    Require(StartPagePrinter(printer));
                    Require(WritePrinter(printer, bytes, bytes.Length, out written) && written == bytes.Length);
                    Require(EndPagePrinter(printer));
                }
                finally
                {
                    EndDocPrinter(printer);
                }
            }
            finally
            {
                ClosePrinter(printer);
            }
        }

        static void Require(bool ok)
        {
            if (!ok)
            {
                throw new System.ComponentModel.Win32Exception();
            }
        }

        /// <summary>Prints through the driver, at most 72mm wide, continuing on further pages when needed.</summary>
        public static void PrintImage(string name, Bitmap image, int copies, string outputFile)
        {
            for (var copy = 0; copy < copies; copy++)
            {
                using (var document = new PrintDocument { DocumentName = "Cafe 7070", PrintController = new StandardPrintController() })
                {
                    document.PrinterSettings.PrinterName = name;
                    if (outputFile != null)
                    {
                        document.PrinterSettings.PrintToFile = true;
                        document.PrinterSettings.PrintFileName = outputFile;
                    }
                    document.OriginAtMargins = false;
                    var top = 0;
                    document.PrintPage += (sender, e) =>
                    {
                        var area = e.PageSettings.PrintableArea;
                        var width = Math.Min(area.Width, image.Width / 203f * 100f);
                        var scale = width / image.Width;
                        var rows = Math.Min(image.Height - top, Math.Max(1, (int)(area.Height / scale)));
                        e.Graphics.DrawImage(image, new RectangleF((area.Width - width) / 2, 0, width, rows * scale), new RectangleF(0, top, image.Width, rows), GraphicsUnit.Pixel);
                        top += rows;
                        e.HasMorePages = top < image.Height;
                    };
                    document.Print();
                }
            }
        }
    }
}
