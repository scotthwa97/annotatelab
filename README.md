# AnnotateLab

AnnotateLab is a local image annotation tool built around **SAM 2.1 Hiera Large**. Click inside an object to predict a mask, correct its edges with a brush and export measurements at the original image resolution.

![AnnotateLab showing an editable butterfly mask, foreground and background prompts, and live measurements](samples/preview.png)

The project grew out of a thesis workflow for point annotation, mask generation and visual review. AnnotateLab brings those steps into one editor. When you add a point, the editor runs the prediction again and replays your brush and eraser strokes so you can keep earlier corrections.

## Try the editor

The four sample images, an editable monarch mask and the manual tools work with Python 3.11 and a recent Chrome browser. You can try them before installing PyTorch or downloading model weights.

```sh
git clone https://github.com/scotthwa97/annotatelab.git
cd annotatelab
python3 server.py --no-browser
```

Open [127.0.0.1:8791](http://127.0.0.1:8791/). On the first image, select **Erase** and drag across a wing. Watch the area and centroid change, then undo the stroke. Use **Brush** to draw a mask from scratch or **Export** to inspect the results. Press Control-C in the terminal to stop the server.

The [sample images](samples/README.txt) are synthetic. The monarch mask is a saved model prediction. Review it as you would any new prediction.

## Enable SAM 2 predictions

The following setup targets macOS with Python 3.11 and Git. Run these commands in the project directory after stopping the server. The [SAM 2 package](https://github.com/facebookresearch/sam2/tree/2b90b9f5ceec907a1c18123530e92e794ad901a4) and model weights are separate downloads. The checkpoint is about 898 MB.

```sh
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
SAM2_BUILD_CUDA=0 python -m pip install --no-build-isolation "git+https://github.com/facebookresearch/sam2.git@2b90b9f5ceec907a1c18123530e92e794ad901a4"
python models/download.py
python server.py --no-browser
```

The downloader checks the [checkpoint checksum](models/SOURCE.txt). The predictor uses Apple Metal through PyTorch MPS when available and CPU otherwise. After setup, inference runs locally.

1. Open **Blue morpho.png** and select **Include**. Click inside the left wing. The first prediction can take about a minute while the model loads.
2. Use **Exclude** to mark unwanted background or **Box** to draw a rectangular prompt. Right-click a point to remove it. The predictor reuses the current image embedding for additional prompts.
3. Refine the outline with **Brush** and **Erase**. Enter a class label and choose **Save object**. **Add** starts another object on the same image.
4. **Save & next** advances to the next image. **Skip** records a reviewed image without a mask.

On macOS with Chrome installed, you can also double-click **Start AnnotateLab.command**. This launcher uses a dedicated browser profile in `.runtime/browser` and sets the initial download folder to `exports/`. Keep its Terminal window open while you work.

## Projects and data

- **Import** starts a project from a folder or individual images. Supported formats include PNG, JPEG, WebP, BMP and single-frame grayscale TIFF. Limits are 16,777,216 pixels and 64 MB per file. The TIFF reader handles upright, uncompressed or Deflate-compressed strips with 8- or 16-bit unsigned samples. It scales intensity to an 8-bit display image.
- **Import CVAT points** matches XML records to untouched images by filename and checks dimensions when available. Review the predicted masks before saving.
- **Export** writes a ZIP of saved annotations. **Restore annotation ZIP** restores masks to untouched images with matching names and dimensions. Keep the original images, since the ZIP excludes them and the importer does not compare image contents.

The server listens only on the local loopback address. Project data, including imported images, lives in the current browser profile's IndexedDB. Use the same profile and port to resume work. Export a backup before clearing browser data or switching profiles.

| File | Contents |
| --- | --- |
| `masks/*.png` | One native-resolution binary mask per object, with foreground 255 and background 0 |
| `measurements.csv` | Area, centroid, centered coordinates, bounding box, perimeter, circularity, aspect ratio and coverage |
| `annotations.xml` | CVAT-style point prompts and explicit skips. Brush-only objects and other objects without an include point are omitted |
| `manifest.json` | Object IDs, labels, colors, points, boxes, brush strokes, mask paths and image review status |

Pixel coordinates start at the upper left. The centered columns use `pos_x = cx - width/2` and `pos_y = height/2 - cy`. Perimeter counts exposed pixel edges, including holes. Circularity is 4π times area divided by squared perimeter. Each object is measured independently, including any overlap with other objects.

## Tests

With the full model server running on port 8791, run the browser tests using Node.js and Playwright, then verify the exported masks and measurements independently with Python.

```sh
npm install --no-save --package-lock=false playwright@1.57.0
npx playwright install chromium
node tests/workflow.cjs
python3 -B tests/verify_export.py
```

The suite uses an isolated browser profile and blocks page requests outside the local server. It exercises point and box prediction, manual corrections, undo and redo, multi-object review, XML import, TIFF display, project resume and ZIP restoration. The Python check recomputes measurements from the exported PNGs. These tests verify the workflow and file formats. Segmentation accuracy on experimental data has not been evaluated.
