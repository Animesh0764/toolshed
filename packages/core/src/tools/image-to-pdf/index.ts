import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { decodeBase64File, formatBytes, makeFile, outputFile } from "../../lib/files";
import { baseName, newPdf, pageLabel, savePdf } from "../../lib/pdf";
import { SAMPLE_JPEG, SAMPLE_PNG } from "../../lib/pdf-samples";

type Out = { pages: { image: number; type: string; width: number; height: number }[]; files: { name: string }[] };

const SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const;

function kind(b: Uint8Array): "png" | "jpeg" | undefined {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  return undefined;
}

export default defineTool({
  id: "image-to-pdf",
  name: "Images to PDF (JPG, PNG)",
  short: "Turn JPG and PNG images into a PDF, one image per page, without uploading them.",
  category: "files",
  keywords: [
    "jpg to pdf",
    "png to pdf",
    "image to pdf",
    "convert images to pdf",
    "photos to pdf",
    "scan to pdf",
    "combine images into pdf",
  ],
  aliases: ["jpg-to-pdf", "png-to-pdf", "img2pdf"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    images: z
      .array(z.string())
      .describe("JPG or PNG images, one per page, in order (base64 content; the CLI takes file paths)")
      .meta({ widget: "file", accept: "image/jpeg,image/png,.jpg,.jpeg,.png", label: "Images" }),
    pageSize: z
      .enum(["fit", "a4", "letter"])
      .default("fit")
      .describe("fit: each page is the image's size · a4 / letter: image scaled to fit the page"),
    orientation: z
      .enum(["auto", "portrait", "landscape"])
      .default("auto")
      .describe("Page orientation for A4 or Letter; auto follows each image")
      .meta({ showWhen: { pageSize: ["a4", "letter"] } }),
    margin: z.number().min(0).max(144).default(0).describe("Margin around each image in points (72 = 1 inch)"),
    outputName: z.string().default("images").describe("Name of the output file, without .pdf"),
  }),
  output: z.object({
    summary: z.string(),
    pages: z
      .array(z.object({ image: z.number().int(), type: z.string(), width: z.number().int(), height: z.number().int() }))
      .describe("Each image and its pixel size"),
    files: z.array(outputFile).describe("The PDF"),
  }),
  primary: "images",
  async run({ images, pageSize, orientation, margin, outputName }) {
    if (!images.length) throw new ToolError("no_images", "No images given.", { hint: "Choose one or more JPG or PNG files." });
    const doc = await newPdf();
    const pages = [];
    for (let i = 0; i < images.length; i++) {
      const bytes = decodeBase64File(images[i] as string, `image #${i + 1}`);
      const type = kind(bytes);
      if (!type)
        throw new ToolError("unsupported_image", `Image #${i + 1} isn't a JPG or PNG.`, {
          hint: "Convert WebP, HEIC or GIF images to JPG or PNG first.",
        });
      let img: Awaited<ReturnType<typeof doc.embedPng>>;
      try {
        img = type === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      } catch (e) {
        throw new ToolError("bad_image", `Couldn't read image #${i + 1}: ${(e as Error).message.split("\n")[0]}`, {
          hint: "The file may be damaged or use an unusual encoding. Re-save it as a standard JPG or PNG.",
        });
      }
      // Pixels map to points 1:1 for "fit", like most image-to-PDF tools (a 1200px image is 1200pt wide).
      let pw: number;
      let ph: number;
      if (pageSize === "fit") {
        pw = img.width + margin * 2;
        ph = img.height + margin * 2;
      } else {
        const [a, b] = SIZES[pageSize];
        const landscape = orientation === "landscape" || (orientation === "auto" && img.width > img.height);
        [pw, ph] = landscape ? [b, a] : [a, b];
      }
      const page = doc.addPage([pw, ph]);
      const boxW = Math.max(1, pw - margin * 2);
      const boxH = Math.max(1, ph - margin * 2);
      const scale = pageSize === "fit" ? 1 : Math.min(boxW / img.width, boxH / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      pages.push({ image: i + 1, type: type === "png" ? "PNG" : "JPEG", width: img.width, height: img.height });
    }
    const out = await savePdf(doc);
    return {
      summary: `Made a PDF with ${pageLabel(pages.length)} from ${images.length} image${images.length === 1 ? "" : "s"} (${formatBytes(out.length)}).`,
      pages,
      files: [makeFile(`${baseName(outputName, "images")}.pdf`, "application/pdf", out)],
    };
  },
  examples: [
    {
      name: "A PNG and a JPG, each page the image's size",
      input: { images: [SAMPLE_PNG, SAMPLE_JPEG], pageSize: "fit" },
      expect: (o: unknown) => {
        const r = o as Out;
        return r.pages.length === 2 && r.pages[0]?.type === "PNG" && r.pages[1]?.type === "JPEG" && r.pages[1]?.width === 32;
      },
    },
    {
      name: "Scan onto A4 with a half-inch margin",
      input: { images: [SAMPLE_JPEG], pageSize: "a4", margin: 36, outputName: "scan" },
      expect: (o: unknown) => (o as Out).files[0]?.name === "scan.pdf",
    },
  ],
  related: ["pdf-merge", "pdf-organize", "pdf-info", "qr-generator"],
  seo: {
    title: "JPG and PNG to PDF converter, without uploading",
    description:
      "Convert JPG and PNG images into one PDF, one image per page, at original size or fitted to A4 or Letter. Runs in your browser: images never leave your device.",
    intro:
      "Choose photos, scans or screenshots, put them in order, and download a single PDF. The conversion happens on your device, so nothing is uploaded.",
    body: `## How the PDF is built

Each image becomes one page, in the order you list them. The image data is embedded as it is: JPGs are copied into the PDF without re-encoding, so there is no extra compression and no quality loss, and PNGs are stored losslessly. That also means the PDF is roughly the size of the images combined. Shrink very large photos first if you need a small file for an upload form.

## Page size

- **Fit** makes every page exactly the size of its image, one pixel to one point. Nothing is cropped or scaled; this is best for screenshots and for images you'll view on screen.
- **A4** and **Letter** scale each image down (or up) to fit inside the page, keeping its proportions, and centre it. Orientation can follow each image (auto: wide images get landscape pages) or be fixed. Use this for scans you'll print or send to someone who expects standard pages.

The margin adds blank space around each image, in points: 36 is half an inch, 72 is one inch.

## Supported images

JPG/JPEG and PNG, including PNGs with transparency (transparent areas show as the white page). WebP, HEIC (iPhone photos), GIF and TIFF aren't supported by pdf-lib; convert them to JPG first. On an iPhone, setting Camera → Formats → Most Compatible saves photos as JPG. EXIF rotation isn't applied, so a phone photo that appears rotated in the PDF needs to be rotated before converting, or fixed afterwards with [Rotate PDF](/tools/pdf-rotate/).

## Privacy, CLI and MCP

The work is done by [pdf-lib](https://pdf-lib.js.org/) in a Web Worker in your browser. No upload, no account, no watermark; the page makes no network requests while you use it.

\`\`\`sh
npx toolshed-cli image-to-pdf page1.jpg page2.jpg page3.png --page-size a4 --margin 36
\`\`\`

The CLI writes the PDF to the current directory; MCP writes it to a temporary folder and returns its path. To combine the result with other PDFs, use [Merge PDF](/tools/pdf-merge/).`,
    faq: [
      {
        q: "Are my images uploaded?",
        a: "No. They are read and converted in your browser with pdf-lib, and never sent to a server.",
      },
      {
        q: "Will my photos lose quality?",
        a: "No. JPGs are embedded without re-encoding and PNGs losslessly, so the PDF holds the original image data.",
      },
      {
        q: "Can I convert HEIC or WebP images?",
        a: "Not directly; pdf-lib supports JPG and PNG. Convert HEIC or WebP to JPG first, then build the PDF.",
      },
      {
        q: "Why is my phone photo sideways in the PDF?",
        a: "Phones often store photos unrotated with an EXIF orientation tag, which isn't applied here. Rotate the image first, or rotate the page afterwards with the Rotate PDF tool.",
      },
    ],
  },
  references: [{ label: "pdf-lib: embedding JPG and PNG images", url: "https://pdf-lib.js.org/#embed-png-and-jpeg-images" }],
  since: "2026-12-11",
});
