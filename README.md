# A Little Piece of You — ASCII Portrait Studio

An interactive, romantic, privacy-first web studio that transforms any photograph into detailed **Full-Color RGB** or **Black & White** ASCII art directly in the browser.

Built with pure **HTML5**, **CSS3**, **Vanilla JavaScript (ES6+)**, and the **HTML Canvas API** — zero frameworks, zero dependencies, and zero servers.

## Features

- **Local Photo & Video Upload**: Click-to-upload or drag-and-drop photos (JPG, PNG, WEBP up to 10 MB) or videos (MP4, WEBM, MOV up to 50 MB) with validation, loading state, replace, and remove controls.
- **Live Video-to-ASCII Playback**: Real-time 24 FPS Canvas ASCII video rendering with Play/Pause, Mute/Unmute, timeline scrubber, live studio controls, and browser-native `.webm` ASCII video recording (`MediaRecorder`).
- **Aspect-Corrected ASCII Engine**: Uses off-screen Canvas sampling with monospace aspect-ratio correction and perceptual luminance (Rec. 601) to preserve facial proportions, eyes, and hair texture.
- **Full-Color RGB & Monochrome Modes**: Instant switching between original pixel-accurate RGB ASCII and classic Black & White ASCII with optional tone inversion.
- **Live Studio Controls**: Resolution / detail slider (60–240 columns), character set presets (*Portrait Balanced*, *High Density*, *Classic*, *Soft Shade*, and *Custom*), brightness, contrast, canvas background themes (*Obsidian*, *Charcoal*, *Midnight*, *Warm Paper*), and one-click reset.
- **Cinematic Reveal Animation**: Non-blocking `requestAnimationFrame` line-by-line reveal with *Replay* and *Skip* controls.
- **High-Quality Exports**:
  - **Download PNG**: High-DPI rendered ASCII artwork preserving color/monochrome mode, background theme, aspect ratio, and your optional personal keepsake note.
  - **Download TXT**: Clean plain-text ASCII with preserved line breaks and spacing.
  - **Copy ASCII**: One-click clipboard copy with fallback and toast feedback.
- **100% Private**: Photographs never leave your device. No servers, no analytics, no external requests, and no `localStorage` persistence of personal photos.

## Project Structure

```text
/
├── index.html
├── style.css
├── script.js
├── README.md
└── assets/
    └── favicon.svg
```

## Running Locally

Open `index.html` directly in any modern browser, or serve the folder with any static server (for example, `python -m http.server 8000`).

## Deploying to GitHub Pages

1. Push this project folder to a GitHub repository.
2. Open the repository on GitHub and go to **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**.
4. Select your branch (e.g., `main`) and folder **`/ (root)`**, then click **Save**.
5. After a minute, your studio will be live at `https://<your-username>.github.io/<repo-name>/`.

## Deploying to Netlify

1. Drag and drop the project folder onto [app.netlify.com/drop](https://app.netlify.com/drop), or connect your GitHub repository with no build command and publish directory `.`.
