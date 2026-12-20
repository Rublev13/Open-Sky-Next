-- Copy the lines you want into ~/.config/hypr/bindings.lua.
-- Change the chords if your keymap already uses them.
o.bind("SUPER + ALT + O", "Open Sky Next", "open-sky-next")
o.bind("SUPER + ALT + ESCAPE", "Stop Open Sky Next", "open-sky-next --stop")

hl.window_rule({
    name = "open-sky-next-bar",
    match = { title = "^Open Sky Next$" },
    float = true,
    pin = true,
    move = { "monitor_w * 0.5 - window_w * 0.5", 40 },
})
hl.window_rule({
    name = "open-sky-next-annotations",
    match = { title = "^Open Sky Next Overlay$" },
    float = true,
    no_focus = true,
    no_initial_focus = true,
    move = { 0, 0 },
    size = { "monitor_w", "monitor_h" },
})
