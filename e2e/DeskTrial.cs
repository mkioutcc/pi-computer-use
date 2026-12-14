using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;

// A disposable, offline Windows target. Never accepts commands or writes user files.
class DeskTrial : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    void Log(string line) { Console.WriteLine(line); Console.Out.Flush(); }
    T Add<T>(T widget, string text, int x, int y, int w, int h) where T : Control {
        widget.Text = text; widget.SetBounds(x,y,w,h); Controls.Add(widget); return widget;
    }
    DeskTrial(string id) {
        Text = "Pi Desktop Trial " + id; Font = new Font("Microsoft JhengHei UI",11);
        AutoScaleMode = AutoScaleMode.None; ClientSize = new Size(460,300); FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.Manual; var area = Screen.PrimaryScreen.WorkingArea;
        TopMost = Environment.GetEnvironmentVariable("DESK_TRIAL_VISIBLE") == "1";
        Location = TopMost ? new Point(area.Left + 50, area.Top + (area.Height - Height)/2)
                           : new Point(area.Right - Width - 24, area.Bottom - Height - 24);
        Activated += (_,e) => Log("activated"); Deactivate += (_,e) => Log("deactivated");
        Add(new Label(),"1   /   收件人",20,18,140,28);
        var entry = Add(new TextBox(),"",20,50,220,32); entry.AccessibleName = "收件人";
        var check = Add(new CheckBox(),"加急",254,47,76,34);
        var send = Add(new Button(),"登記",337,45,100,38);
        var msg = Add(new Label(),"尚未登記",20,94,408,29);
        send.Click += (_,e) => { bool ok = entry.Text == "測試松鼠42" && check.Checked;
            msg.Text = ok ? "登記成功：測試松鼠42（加急）" : "登記失敗"; Log(ok ? "A:pass" : "A:fail"); };
        Add(new Label(),"2   /   色票與數量",20,143,300,30);
        var tiles = Add(new Panel(),"",20,181,198,52); int color = -1;
        var colors = new[]{Color.RoyalBlue,Color.DarkOrange,Color.SeaGreen};
        tiles.Paint += (_,e) => { for(int i=0;i<3;i++) using(var b = new SolidBrush(colors[i])) {
            e.Graphics.FillRectangle(b,i*66+3,3,60,46);
            if(i==color) e.Graphics.DrawRectangle(Pens.Black,i*66,0,65,51);
        }};
        var inc = Add(new Button(),"+1",236,186,80,38); int count = 0;
        var verify = Add(new Button(),"確認",337,186,100,38);
        var result = Add(new Label(),"未選色 × 0",20,250,410,35);
        Action update = () => { result.Text = new[]{"未選色","藍色","橘色","綠色"}[color+1] + " × " + count; };
        tiles.MouseDown += (_,e) => { color = Math.Min(2,e.X/66); tiles.Invalidate(); update(); Log("color:"+color); };
        inc.Click += (_,e) => { count++; update(); Log("count:"+count); };
        verify.Click += (_,e) => { bool ok = count == 2 && color == 1;
            result.Text = ok ? "確認成功：橘色 × 2" : "確認失敗"; Log(ok ? "B:pass" : "B:fail"); };
        if (Environment.GetEnvironmentVariable("DESK_TRIAL_CANVAS") == "1") {
            ClientSize = new Size(460,475);
            Location = new Point(area.Left+30,area.Top+40);
            var canvas = Add(new Panel(),"",20,300,420,100);
            canvas.AccessibleName = "Trial canvas"; canvas.BackColor = Color.White;
            Point start = Point.Empty; Rectangle ellipse = Rectangle.Empty;
            // In the opt-in foreground trial, emulate canvases which check live mouse state.
            var physicalOnly = Environment.GetEnvironmentVariable("DESK_TRIAL_VISIBLE") == "1";
            bool dragging = false;
            canvas.MouseDown += (_,e) => {
                dragging = !physicalOnly || (Control.MouseButtons & MouseButtons.Left) == MouseButtons.Left;
                if (!dragging) { result.Text="No live button"; Log("ignored-posted-drag"); return; }
                start=e.Location; canvas.Capture=true;
            };
            canvas.MouseUp += (_,e) => {
                canvas.Capture=false;
                if (!dragging) return;
                dragging=false;
                ellipse = new Rectangle(Math.Min(e.X,start.X), Math.Min(e.Y,start.Y), Math.Abs(e.X-start.X), Math.Abs(e.Y-start.Y));
                canvas.Invalidate(); result.Text = "Ellipse " + ellipse.Width + "x" + ellipse.Height; Log(result.Text);
            };
            canvas.Paint += (_,e) => { if(!ellipse.IsEmpty) e.Graphics.FillEllipse(Brushes.DarkGreen,ellipse); };
            var popup = Add(new Button(),"Open dialog",20,415,142,35);
            var minimize = Add(new Button(),"Minimize",180,415,125,35);
            minimize.Click += (_,e) => { BeginInvoke(new Action(()=>WindowState = FormWindowState.Minimized)); };
            popup.Click += (_,e) => BeginInvoke(new Action(()=>{
                using (var dialog = new Form()) {
                    dialog.Text = "Trial dialog " + id; dialog.ClientSize = new Size(280,115);
                    dialog.StartPosition = FormStartPosition.CenterParent;
                    var close = new Button { Text="Finish dialog", Left=20, Top=25, Width=160 };
                    close.Click += (s,a) => dialog.Close();dialog.Controls.Add(close);
                    dialog.Shown += (s,a) => Log("modal-open");
                    dialog.ShowDialog(this);Log("modal-closed");
                }
            }));
        }
        Shown += (_,e) => { Log("ready"); var t = new System.Threading.Thread(() => {
            Console.ReadLine(); if(IsHandleCreated) BeginInvoke(new Action(Close));
        }); t.IsBackground = true; t.Start(); };
    }
    [STAThread] static void Main(string[] args) {
        if(args.Length != 1) return;
        Application.EnableVisualStyles(); Application.Run(new DeskTrial(args[0]));
    }
}
