// A Windows wheel goes to the cursor. A direct scroll command belongs to
// the foreground app on the shared display, even if the pointer was left
// on Open Sky Next. Keep the chosen pane when the pointer is over it.
const { needsFocus } = require("./controls/guard");

function bindWheel(os, id, bounds, driver) {
  const display = bounds && os.display(bounds);
  const target = id && os.snapshot(id);
  const area = target && os.client(id);
  if (
    !display ||
    !area ||
    target.display !== display ||
    target.state === "minimized"
  )
    throw Error(needsFocus);
  const x = Math.max(area.x, bounds.x);
  const y = Math.max(area.y, bounds.y);
  const right = Math.min(area.x + area.width, bounds.x + bounds.width);
  const bottom = Math.min(area.y + area.height, bounds.y + bounds.height);
  if (right <= x || bottom <= y) throw Error(needsFocus);

  const clicks = driver.clicks();
  const strokes = driver.strokes();
  const cursor = driver.cursorPixels();
  const inside =
    cursor.x >= x &&
    cursor.y >= y &&
    cursor.x < right &&
    cursor.y < bottom &&
    os.rootAt(cursor) === id;
  const point = inside
    ? cursor
    : {
        x: Math.floor((x + right) / 2),
        y: Math.floor((y + bottom) / 2),
      };
  function verify() {
    const current = os.snapshot(id);
    const client = current && os.client(id);
    if (
      !client ||
      current.pid !== target.pid ||
      current.display !== display ||
      current.state !== target.state ||
      client.x !== area.x ||
      client.y !== area.y ||
      client.width !== area.width ||
      client.height !== area.height ||
      os.foreground() !== id ||
      os.rootAt(point) !== id ||
      driver.clicks() !== clicks ||
      driver.strokes() !== strokes ||
      driver.pressing() ||
      driver.typing()
    )
      throw Error(needsFocus);
  }
  verify();
  return async (pointer, check, dy) => {
    const stillThere = async () => {
      await check();
      verify();
    };
    const send = () => {
      verify();
      const p = driver.cursorPixels();
      if (p.x !== point.x || p.y !== point.y) throw Error(needsFocus);
      driver.scroll(dy);
    };
    if (!inside) return pointer.borrow(point, stillThere, send);
    await stillThere();
    send();
  };
}

module.exports = { bindWheel };
