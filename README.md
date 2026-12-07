# Virtual painting gallery

A 3D room that visitors walk through in the browser. They click (or tap) a painting to see it up close with its title and description.

Built with plain HTML/JS and [Three.js](https://threejs.org), loaded from a CDN. There is no build step and nothing to install.

## Try it on your computer

```sh
cd painting-gallery
python3 -m http.server 8000
```
Then open http://localhost:8000. Opening `index.html` directly from Finder will **not** work: browsers need it served over http.

## Add your paintings

1. Put the photos in `images/`. JPG works best. Crop each photo to the painting's edges, and keep the longest side around 2000 px so the page stays fast. On a Mac you can resize everything at once:
   ```sh
   sips -Z 2000 images/*.jpg
   ```
2. Edit `paintings.json`. There is one entry per painting, in the order you want them hung:
   ```json
   { "file": "my-painting.jpg", "title": "My Painting", "year": 2026,
     "size": "60 × 80 cm", "description": "A sentence or two about it." }
   ```
   - `size` is optional, written **width × height**. When it is given, the painting hangs at its real size. Without it, it gets a default size.
   - `medium` is optional and defaults to "Acrylic on canvas".
   - Hanging order: 1st on the left, 2nd on the right, 3rd on the left, and so on. With an odd number of paintings, the last one goes on the end wall. The room grows to fit.
3. Change the gallery name, subtitle and your name at the top of `paintings.json`.
   - Frames: set `"frame"` in the `gallery` block to choose the style for all paintings: `"none"` (bare canvas, the default), `"black"`, `"oak"` or `"white"`. Add `"frame"` to a single painting to give it a different style.
   - To compare the styles without editing anything, open the gallery with `?frame=oak` (or `none`, `black`, `white`) at the end of the address.
4. Delete the `placeholder-*.jpg` files.

## Publish on GitHub Pages (free)

1. Create a GitHub account, then a new **public** repository. Naming it `<your-username>.github.io` makes the gallery live at `https://<your-username>.github.io`. Any other name, e.g. `gallery`, puts it at `https://<your-username>.github.io/gallery/`.
2. Upload the contents of this folder (`index.html`, `gallery.js`, `paintings.json`, `images/`). You can drag them into the repo with "Add file → Upload files", or push with git.
3. In the repo go to **Settings → Pages → Build and deployment**, choose *Deploy from a branch*, pick `main` and `/ (root)`, then click Save.
4. After a minute or two the site is live at the address above. To update it, change the files in the repo and the site refreshes automatically.

## Controls

- **Computer:** WASD (or ZQSD on French keyboards) or the arrow keys to walk. Mouse to look around, Shift to walk faster. Click a painting to view it, then ← → to browse and Esc to pause.
- **Phone/tablet:** left joystick ("Walk") to move and right joystick ("Look") to turn; you can also drag anywhere to look. Tap a painting to view it.
