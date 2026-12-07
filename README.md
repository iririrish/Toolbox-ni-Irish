# Toolbox ni Irish — Online Utility Hub

Image compressor, PDF tools, and more. Everything runs in your browser, so your files are never uploaded anywhere.

## Standing instruction

> create a read me everytime you create new edits to the website

Every time the website is edited, this README is updated with a new entry in the Changelog below.

## How to host on GitHub Pages

1. Create a new repository on GitHub.
2. Upload all the files to the root of the repo: `index.html`, `sw.js`, `manifest.webmanifest`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, and `README.md`.
3. Go to **Settings → Pages**.
4. Set the source to **Deploy from a branch**, then choose `main` and `/(root)`.
5. After a minute, the site is live at `https://<username>.github.io/<repo>/`.

## Install on your phone (PWA)

The site can be installed like an app. There is no app store or APK needed.

- **Android (Chrome):** open your GitHub Pages link, tap the ⋮ menu, then **Install app** (or **Add to Home screen**). The **Install app** button on the site also works.
- **iPhone (Safari):** open the link, tap Share, then **Add to Home Screen**.
- It must be opened from the `https://` GitHub Pages link, not from the downloaded file.

### Does it work offline?

Open the app once while online. After that:

| Works offline | Needs internet the first time, then works offline |
|---------------|--------------------------------------------------|
| Image Compressor, Resizer, Converter, Rotator, Image to PDF, Photo Frame Maker, Photo Print Sheet (layout and PDF) | Background Remover and the Photo Print Sheet's background removal (download an AI model on first use), GIF Maker, Video to GIF and GIF Remove Background (load small libraries on first use; the AI method also downloads the model) |
| PDF Merger, Splitter, Page Rotator, PDF Scanner | OCR (downloads engine and language data on first use) |
| PDF to JPG/PNG, PDF to Text, previews | |
| Word Counter, Case Converter | |

Offline support saves the page and its libraries in the browser's cache. The Link Shortener always needs internet. The QR tools load three small libraries (QR maker, QR reader, ZIP) the first time you open the site online, then work offline. If you clear your browser data, open the app online once more. Background Remover and OCR offline use has not been tested, so try them in airplane mode before relying on them.

## Tools

### Working now

| Category | Tools |
|----------|-------|
| Image | Image Compressor, Image Resizer, Image Converter (PNG/JPG/WEBP), Image Rotator and Flipper, Image to PDF, Background Remover, GIF Maker, GIF Remove Background, Video to GIF, Photo Frame Maker, Transparent Backdrop, Scrapbook / Flipbook Maker, Photo Print Sheet, Screenshot Stitcher |
| PDF | PDF Merger, PDF Splitter / Page Extractor, PDF Page Rotator, PDF to JPG/PNG, PDF to Text, PDF Scanner |
| Text | Word Counter, Case Converter, OCR (image or scanned PDF to text), Link Shortener, QR Code Generator, QR Code and Barcode Reader, Random Picker / Wheel Spinner, Pomodoro Timer and Focus Stopwatch |

### Planned (shown as "soon" on the site)

- **Image:** Cropper, Color Picker, Metadata Viewer, Favicon Generator, QR Code from Image, Blur or Pixelate, Add Watermark, Border and Rounded Corners
- **PDF:** Page Numbers, Watermarks, Password Protection, PDF Unlocker, Text to PDF, PDF Compare, PDF Signature, PDF Form Filler, PDF Compressor

## Site features

- Dark / light mode (preference is remembered)
- Favorites (star any tool)
- Global search with `Ctrl + K`
- Recently used tools
- Drag and drop files
- Batch processing for image tools
- Keyboard shortcuts: `Ctrl + K` search, `Ctrl + Enter` run the open tool, `Esc` close

## Tech notes

- The site itself is one file, `index.html` (HTML, CSS, and JavaScript together). The other files make it installable: `manifest.webmanifest` (app name and icons), `sw.js` (offline support), and the icon PNGs.
- Libraries loaded from cdnjs: [pdf-lib](https://pdf-lib.js.org/) (merge, split, rotate PDFs) and [jsPDF](https://github.com/parallax/jsPDF) (Image to PDF, PDF Scanner).
- Loaded only when a tool needs them: [pdf.js](https://mozilla.github.io/pdf.js/) (PDF to JPG/PNG, PDF to Text, OCR on PDFs) and [Tesseract.js](https://tesseract.projectnaptha.com/) (OCR).
- Background Remover uses [@imgly/background-removal](https://github.com/imgly/background-removal-js), loaded from jsDelivr. Its AI model (about 40–80 MB) downloads on first use, then the browser caches it. Images are still processed on your device.
- OCR downloads language data on first use. These tools need an internet connection the first time.
- GIF Maker and Video to GIF use [gifenc](https://github.com/mattdesl/gifenc) to build GIFs. Video to GIF reads frames with the browser's built-in video player, so it supports the formats your browser can play (usually MP4 and WebM). GIF Remove Background uses [gifuct-js](https://github.com/matt-way/gifuct-js) to read GIF frames, then gifenc to save them. Both load from jsDelivr when first used.
- Favorites, recent tools, and theme are saved in the browser's `localStorage`.
- Design: Retro-Futurism style (neon cyan, hot pink, and purple on deep indigo), chosen with the ui-ux-pro-max design skill. Fonts are Orbitron (headings) and Exo 2 (body), loaded from Google Fonts. Icons are inline SVG, so no icon library is needed.

## Changelog

### v2.7 — PRC to GLB, Transparent Backdrop, Scrapbook / Flipbook Maker, and a link shortener fix
- **3D PDF to GLB now converts PRC models** (the message "This PDF only has PRC models. Converting PRC to GLB is not supported yet" is gone for files it can read).
  - New file `prc3d.js` reads the PRC file (sections, graphics styles and colors, the assembly tree with its transforms, triangle meshes, and B-rep surfaces) and hands the result to the same GLB builder, checker and watermark options as U3D. It runs in the Web Worker and is loaded only when a PRC model is converted.
  - Read: ready-made triangle meshes (triangles, fans and stripes, with or without stored normals; missing normals are smoothed using the file's crease angle), colors, materials and transparency, part and assembly placement, and untrimmed B-rep surfaces (NURBS, plane, cylinder, cone, sphere, torus), including the compressed Bezier-patch form that Asymptote writes.
  - Not read yet, and refused with a plain message instead of making a damaged GLB: highly compressed meshes, cut-to-shape (trimmed) CAD surfaces, blend and other rare surface types, mesh colors per vertex, polyfaces, textures, linked files. Lines and points are not carried into the GLB yet, and a note says how many were left out. The original `.prc` can still be downloaded.
  - If a model is only partly readable the converter says so and offers "Make a partial GLB anyway", the same as for U3D.
  - Checked with generated PRC files (meshes, transforms, transparency, spheres, cylinders, tori, NURBS patches), Asymptote output, and PRC inside real PDFs through the page; every GLB passed the Khronos glTF validator with no errors or warnings. Damaged and cut-off files were fuzzed and always end in a clear message.
  - Credit: the PRC layout was worked out from the Asymptote PRC writer and describer (github.com/vectorgraphics/asymptote, GNU LGPL v3), including the number coding table. `prc3d.js` is therefore offered under the GNU LGPL v3 or later; the rest of the site is unchanged.
- Added **Transparent Backdrop** (Image tools): puts a see-through colored rectangle behind a picture (with space and rounded corners you choose) or over it, instead of removing the background. Choose the color and opacity. Saves a PNG.
- Added **Scrapbook / Flipbook Maker** (Image tools): add photos, scans or a PDF, put the pages in order, and save one HTML flipbook file with page turns, arrow keys, swipe and full screen. It opens in any browser and works offline. Then paste the web address where you put the file to get a **QR code** (PNG) and an optional **short link**. This site cannot host the flipbook for you, so the file must be put online somewhere first (a GitHub Pages repo or any web host).
- **Fixed the Link Shortener** ("Could not reach the shortening service"): the request to is.gd is blocked by some browsers, so it now falls back to is.gd's script mode and then to its sister service v.gd. If neither can be reached the message still offers the manual is.gd link. The QR/flipbook short link uses the same code.
- Added `prc3d.js` to the offline file list and bumped the offline cache to v2.7.

### v2.6 — Random Picker / Wheel Spinner and Pomodoro Timer and Focus Stopwatch
- Added **Random Picker / Wheel Spinner** (in the Text tools).
  - Type your options, one per line, and spin a colorful wheel. The winner is chosen fairly by the browser's secure random generator first, and the wheel is then spun to land on it, so the animation always matches the result.
  - Options: remove the winner after each spin, a spin time of 2 to 10 seconds, and tick and win sounds. Add a line twice to give it better odds. Up to 100 options.
  - **Pick without the wheel:** pick 1 or more random winners from the list (no repeats) with a Copy button.
  - **Shuffle order** mixes the list. Your options are saved in this browser, and a history shows the last spins.
  - People who set "reduce motion" get the result instantly, without the spin.
- Added **Pomodoro Timer and Focus Stopwatch** (in the Text tools).
  - **Pomodoro:** Focus, Short break, and Long break, with a progress ring. You choose the minutes and how many focus sessions come before a long break. Options: start the next session automatically, a sound when time is up, and keep the screen on.
  - A short message, a sound, and a phone vibration when a session ends. A browser notification appears if you allow it.
  - **Today's log** counts finished focus sessions and focused minutes. An optional "Working on" note.
  - **Stopwatch** with Start/Stop, Lap, Reset, a lap list with Copy, and Add to focus log.
  - Timers keep running when you close the tool window. The header shows a small timer button that opens it again, and the browser tab title shows the time left. Time is measured by the clock, so it stays accurate in a background tab.
- Added Wheel spinner and Pomodoro timer chips to the top card. Bumped the offline cache to v2.6. No other tools were changed.

### v2.5 — Screenshot Stitcher and a long-image option for PDF to JPG
- Added **Screenshot Stitcher** (in the Image tools). Take several screenshots while scrolling a page (for example a long Google Form), add them here in order, and get one long, full-page image.
  - **Auto matching:** it finds where each screenshot overlaps the next, so you do not have to line them up. It also works with JPG screenshots.
  - **Remove fixed header / footer (px):** cut a sticky bar that appears on every screenshot, so it does not repeat in the result.
  - **Simple joining:** for screenshots that do not overlap.
  - If it cannot find an overlap (for example, a mostly blank area), it estimates it from the other joins and says so. A little repeated area is possible, but no content is dropped.
  - Very long results are split into several images of up to 30,000 px each, because browsers cannot make bigger images.
- **PDF to JPG/PNG** has a new **Output** choice: *one long image* puts all pages of the PDF in a single tall image. Handy for a web page saved with Print > Save as PDF.
- Added a Stitch screenshots chip to the top card. Bumped the offline cache to v2.5. No other tools were changed.

### v2.4 — 3D PDF to GLB and GLB Watermark
- Added **3D PDF to GLB** (PDF tools). Everything runs in your browser; nothing is uploaded.
  - Finds 3D models inside a PDF automatically (3D and RichMedia areas, attached files, password-free protected PDFs, damaged PDFs) and tells U3D from PRC.
  - **U3D** is converted to GLB: shapes, normals, vertex colours, materials, transparency, textures, scene layout, units and up direction (Z-up to Y-up, read from the PDF's view).
  - **PRC** is detected and explained as not yet supported; the original `.prc` can be downloaded.
  - Never makes a broken file: every GLB is checked before download. Cut-off models, models with only lines or points, and PDFs that need a password stop with a clear message instead. A cut-off model can be saved as an explicitly marked partial GLB.
  - Shows progress, a 3D preview and a download button. Works on a background thread so the page stays responsive.
  - Not included yet: line and point sets, animation, several texture layers on one surface (the first is kept; a note says so).
- Added **GLB Watermark** (Image tools), and the same watermark options inside the converter: a visible text label (front and back, position, style, opacity) and a hidden copyright tag saved in the file info.
- New file `pdf3d.js` (the engine). `sw.js` now caches it and the 3D preview library; cache version `toolbox-v2.4`. The U3D decoding is a JavaScript port of the open-source U3D reference code (Apache 2.0).

### v2.3 — QR Code Generator and QR Code and Barcode Reader
- Added **QR Code Generator** (in the Text tools) with a live preview.
  - **Content types:** URL, Email, Phone, SMS, Zalo / WhatsApp chat, Geo location, Freeform text, Calendar event, Bitcoin, VietQR bank transfer, Wi-Fi access, Digital contact (vCard, with first and last name, company, job title, two phones, email, website, address, and note), and a **Bulk generator** (one item per line, up to 100).
  - **Style:** 9 color themes plus a Remix button, 12 module shapes, 8 finder frames, 10 finder centers, module, canvas, frame and center colors, and Save my style / Reset.
  - **Center logo:** upload your own image, set its size, and choose whether it gets a background plate. (Brand logos are not included.)
  - **Text:** a top heading and a bottom caption, with a choice of font.
  - **Layout:** module size, card corner radius, padding, size (240 to 1200 px), and damage recovery (L, M, Q, H). Damage recovery switches to H automatically when there is a logo.
  - **Scan readiness:** the tool really tries to scan the code it just drew and tells you if it can be read. It also warns about low contrast, light-on-dark codes, and small modules.
  - **Export:** PNG (1x, 2x, 4x), SVG, and PDF. Bulk mode downloads a ZIP of PNGs or SVGs, or a PDF sheet with 12 codes per page.
- Added **QR Code and Barcode Reader** (in the Text tools). Read a code from a photo, a screenshot, a pasted image, or your camera. It understands links, Wi-Fi (with a Copy password button), contacts, events, locations, SMS, email, phone, Bitcoin, and VietQR bank transfers (bank, account, amount, message). Links are never opened for you.
- Barcodes (EAN-13, EAN-8, UPC-A, UPC-E, Code 128) are read in browsers that support it (Chrome, Edge, Safari). Other browsers read QR codes only and say so.
- The VietQR bank list has 18 common banks. Check the bank code with your bank before printing.
- Everything runs on your device. Added a QR code chip to the top card. Bumped the offline cache to v2.3. No other tools were changed.

### v2.2 — Link Shortener
- Added **Link Shortener** (in the Text tools). Paste a long link and get a short one, with a Copy button.
- Optional **custom name** for the short link (letters, numbers, and underscores). If the name is taken, the tool shows the service's message.
- **Use this website's link** button (when the site is online) to shorten your own GitHub Pages address.
- Keeps your last 10 short links in this browser, with Copy buttons and a Clear button.
- Checks the link first: it adds `https://` if missing and only allows http and https links.
- It uses the free **is.gd** service (no account or key). The link you type is sent to is.gd, so this is the one tool that needs internet and sends something off your device. Your files are never involved. If the service can't be reached, the tool shows a link to finish on is.gd directly.
- Bumped the offline cache to v2.2. No other tools were changed.

### v2.1 — Photo Print Sheet (1x1 / ID photos to PDF)
- Added **Photo Print Sheet**, a step-by-step tool for printing photos on a sheet of paper.
  1. **Upload a photo.** The background is removed with AI and replaced with white (you can turn this off). You see the original next to the print version, and can replace the photo at any time.
  2. **Photo size.** Presets: 1 x 1 inch, 2 x 2 inches, Passport (35 x 45 mm), 2R, 3R, 4R, or type your own width and height in inches or centimeters. The size is always shown in both inches and centimeters. Fit mode crops to fill the frame without stretching, or shows the whole photo. Zoom and move sliders let you choose the framing.
  3. **Paper size.** A4, A5, Letter, Legal, Long bond (8.5 x 13 in), or a custom size. Portrait, landscape, or auto (picks whichever fits more photos). Adjustable margin and spacing, and photos can be centered or start at the top.
  4. **Copies.** "Fill the page" fits as many as possible, or set the exact number. If you ask for more than one sheet holds, it makes extra sheets.
  5. **Print options.** Trim guides (none, a border around each photo, or cut lines), lossless PNG or smaller JPEG, and 300 or 600 DPI.
  6. **Download a PDF.** The page and the photos are in real physical size. Print at "Actual size" or 100%.
- A live preview of the whole sheet updates as you change any setting. It shows photos per row and per column, the total copies, and the number of sheets.
- Tested: a 2 x 2 inch photo, 9 copies on A4 came out as nine 50.8 mm squares, centered, with 2.54 mm spacing, on a 210 x 297 mm page.
- Background removal needs internet the first time (it downloads the AI model). If it fails, a "Use original background" button lets you continue. The layout, preview, and PDF work offline.
- Added a Photo print chip to the top card. Bumped the offline cache to v2.1. No other tools were changed.

### v2.0 — Futuristic retro redesign
- New look based on the **Retro-Futurism** style: neon cyan, hot pink, and purple on deep indigo, with an 80s sunset sun, a perspective grid floor, and soft glow on cards and buttons.
- Dark mode now adds faint **CRT scanlines**. The main title does a short glitch when the page loads, and the status dot blinks.
- Light mode is a daytime version of the same style: lavender background, purple accents, and hard pink shadows.
- **Dark mode is now the default** for new visitors. If you already picked light or dark, the site remembers your choice.
- Replaced all emoji icons with clean **SVG icons** (tools, categories, logo, theme button).
- New fonts: **Orbitron** for headings and **Exo 2** for body text.
- Cards in each row now have the same height. Buttons, close buttons, and chips are at least 40–44px tall for easier tapping.
- Accessibility: pink keyboard focus ring on every control, and animation and glitch effects turn off for people who set "reduce motion".
- New app icons and dark theme colors for the installed phone app. If you installed it before, remove it and install again to see the new icon.
- All tools work the same as before. Nothing was removed.
- Bumped the offline cache to v2.0.

### v1.10 — Photo Frame Maker now removes #00FF00
- Changed **Photo Frame Maker**. It no longer looks for photo slots on its own. It now removes pure green (**#00FF00**) from the image and makes it transparent, so you can fill your frame's slots with green and get see-through slots.
- Options: the color to remove (default #00FF00), **Tolerance (%)** for green that is not perfectly pure (for example after JPG compression), and **Clean green edges (px)**, which removes the light green fringe left at the edge of the slots. It only trims greenish pixels, so the frame edge stays.
- Other colors, such as the frame, flowers, and text, are kept. Green decorations that are not close to #00FF00 are kept too.
- Saves a PNG to keep the transparency. If no green is found, it tells you to raise the tolerance or check the color.
- Removed the automatic slot detection and the outside-background options from this tool.
- Bumped the offline cache to v1.10.

### v1.9 — Photo Frame Maker
- Added **Photo Frame Maker**: upload a frame such as a Canva photo strip and it makes the photo slots transparent, so you can put your own photos behind the frame. It saves a PNG, which keeps the transparency.
- It finds the frame color on its own, then finds the large boxes inside the frame and clears them. Small decorations (flowers, stickers, text) and the frame itself are kept.
- It can also remove a plain background around the frame. It skips this on its own if it would erase the frame.
- Options: turn slots and outside removal on or off, set how closely colors must match the frame, expand the slots by a few pixels so no edge shows, or pick the frame color yourself.
- Tested on a three-photo strip with flowers on the edges. Slots with very round or irregular shapes, or frames with photos that are dark right up to the edge, may need the Frame match slider or a custom frame color.
- Bumped the offline cache to v1.9.

### v1.8 — Video to GIF
- Added **Video to GIF**: turn a clip into an animated GIF. Choose the start time, length, frames per second, and width.
- Videos now show a small preview and their length before you run the tool.
- Limit of 150 frames per GIF (for example, 15 seconds at 10 frames per second). The tool shows a clear message if you go over.
- Dropping a video on the top card opens Video to GIF. Added a Video → GIF chip there too.
- Works with formats your browser can play, usually MP4 and WebM. Some phone formats (like certain HEVC/.mov files) may not play in every browser.
- Bumped the offline cache to v1.8.

### v1.7 — GIF Maker and GIF Remove Background
- Added **GIF Maker**: turn 2 or more images into an animated GIF. Choose the frame delay, the width, and whether it loops forever or plays once. Set the frame order with ↑ ↓ before you run it.
- Added **GIF Remove Background**: make a GIF's background transparent. It has two methods:
  - **Solid color** (fast): removes a plain background. Choose auto (top-left pixel), white, black, green, or a custom color, and set the tolerance. It only removes background that touches the edges, so matching colors inside the subject (for example, white eyes) stay.
  - **AI** (slow): works on any background, one frame at a time. Limited to 80 frames.
- GIF transparency is on or off per pixel, so edges can look slightly rough compared with PNG.
- Removed both tools from the "soon" list and added a GIF Maker chip to the hero card.
- Bumped the offline cache to v1.7.

### v1.6 — Preview before processing, GIF tools coming soon
- **Preview before processing:** files you add now show a thumbnail before you press Run. Images show the picture. PDFs show page 1 and the page count.
- Each file has a **×** button to remove it. When a tool takes several files (for example PDF Merger or Image to PDF), each file also has **↑ ↓** buttons to change the order before you run it.
- Added **GIF Maker** and **GIF Remove Background** as "soon" cards. They are planned and not built yet.
- Bumped the offline cache to v1.6 so phones pick up the update.

### v1.5 — Vertical previews and custom scrollbar
- PDF previews now scroll **up and down** instead of sideways, so there is no horizontal slider. Pages stack in one column and the preview box scrolls vertically. This works on phones too.
- Page thumbnails are larger and sharper (they fill the width of the box).
- Long file names now wrap, and result buttons wrap onto a new line on small screens, so nothing pushes the page sideways.
- New scrollbar style across the whole site: thin, rounded, and see-through, with **no up/down arrow buttons**. It has light and dark mode colors and gets a bit darker on hover. Firefox uses its own thin scrollbar.
- Bumped the offline cache to v1.5 so phones pick up the update.

### v1.4 — Installable phone app with offline support
- Made the site a **PWA**: it can be installed on Android and iPhone and opens full screen like an app.
- Added `manifest.webmanifest`, `sw.js` (service worker), and app icons (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).
- Added an **Install app** button in the header. On Android it opens the install prompt. On iPhone it shows the Add to Home Screen steps.
- The service worker saves the site and its libraries (pdf-lib, jsPDF, pdf.js, Tesseract.js) on first visit, so most tools work offline.
- Background Remover and OCR models are saved after their first use.
- Hid the Shortcuts button on phones, since phones have no keyboard.

### v1.3.1 — Dark mode text fix
- Fixed text boxes showing black text on a dark background in dark mode. This affected Case Converter, Word Counter, and the text preview in PDF to Text and OCR. Text is now light in dark mode and dark in light mode.
- Placeholder text ("Type or paste text…") now uses a softer color that is readable in both modes.
- Dropdown menus and scrollbars now follow the current theme.

### v1.3 — Previews for most tools
- **Text results** (PDF to Text, OCR) now show the extracted text in a box on the page, with a **Copy text** button. Download still works.
- **PDF results** (Merger, Splitter, Page Rotator, Image to PDF, PDF Scanner) now show page thumbnails (first 12 pages, first 6 files). Each result also has an **Open** link to view the full PDF in a new tab.
- **PDF Merger** shows "3 files → 12 pages" and color-codes each thumbnail by the file it came from, so you can see where each file landed.
- Image tools keep their image previews from v1.2.
- PDF previews load pdf.js from cdnjs, so they need internet the first time.

### v1.2 — Previews and Copy button
- Removed the model download hint from the Background Remover.
- Added a **preview** for image results. After you run an image tool, each result shows a thumbnail (with a checkerboard behind it so transparent areas are visible).
- Added a **Copy** button to Background Remover results. It copies the image to your clipboard as a PNG, so you can paste it straight into chats, docs, or design apps. Download still works as before.

### v1.1.1 — Background Remover fix
- Fixed the error "Expected void, received string" in Background Remover. The progress callback was returning a value, which the AI library rejects. It now returns nothing.

### v1.1 — Background Remover, PDF to JPG, PDF to Text, OCR, Scanner
- Added **Background Remover** (AI, transparent or white background).
- Added **PDF to JPG/PNG** (one image per page, choose scale).
- Added **PDF to Text** (extracts text from PDFs that have real text).
- Added **OCR** (reads text from photos and scanned PDFs; English, Tagalog, Spanish, French, German).
- Added **PDF Scanner** (photos of paper to a cleaned-up PDF; color, grayscale, or black and white).
- Tools now show progress on the Run button, and some show a short hint (for example, model download size).
- Added hero chips for Remove background, PDF → JPG, and OCR.
- Removed these tools from the "soon" list. There are now 15 working tools.

### v1.0 — Initial release
- Created the site layout: header, hero with drop card and format chips, search bar, category cards, and tool grid.
- Added 10 working tools (5 image, 3 PDF, 2 text).
- Added dark/light mode, favorites, recently used, `Ctrl + K` search, drag and drop, batch image processing, and keyboard shortcuts.
- Added "soon" placeholders for planned tools.
- Added this README.
