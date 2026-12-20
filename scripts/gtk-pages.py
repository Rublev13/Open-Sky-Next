"""Long GTK3 document used only on the private Xvfb desktop in check-gtk-pages.js."""
import json
import os
import re
import sys

if not (
    os.getenv("GITHUB_ACTIONS") == "true"
    and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted"
    and os.getenv("GDK_BACKEND") == "x11"
    and not os.getenv("WAYLAND_DISPLAY")
    and re.fullmatch(r":\d+", os.getenv("DISPLAY", ""))
    and re.search(r"/xvfb-run\.[^/]+/Xauthority$", os.getenv("XAUTHORITY", ""))
):
    sys.exit("Requires a private Xvfb display on a disposable runner")

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("GdkX11", "3.0")
from gi.repository import GdkX11, GLib, Gtk

Gtk.Settings.get_default().set_property("gtk-enable-animations", False)
window = Gtk.Window(title="Open Sky Next GTK3 test")
window.set_default_size(620, 440)
pane = Gtk.ScrolledWindow()
view = Gtk.TextView()
buffer = view.get_buffer()
buffer.set_text("\n".join(f"# Sample heading {i}" for i in range(600)))
buffer.place_cursor(buffer.get_start_iter())
pane.add(view)
window.add(pane)
window.show_all()
view.grab_focus()
adjustment = pane.get_vadjustment()
last = None


def report():
    global last
    if adjustment.get_upper() > 2 * adjustment.get_page_size():
        current = [window.get_window().get_xid(), round(adjustment.get_value())]
        if current != last:
            print(json.dumps(current), flush=True)
            last = current
    return True


GLib.timeout_add(25, report)
GLib.timeout_add_seconds(25, Gtk.main_quit)
Gtk.main()
