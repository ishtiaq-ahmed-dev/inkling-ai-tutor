import { uid, type ImageItem } from "./core";

const PAGE_W = 900; // world units; about the width of the visible board at 100% on a laptop
const MAX_PAGES = 40;

async function pdfPages(file: File, max = MAX_PAGES): Promise<{ src: string; ratio: number }[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const out: { src: string; ratio: number }[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, max); n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 1600 / base.width }); // sharp enough to zoom in and read small print
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    out.push({ src: c.toDataURL("image/jpeg", 0.85), ratio: vp.height / vp.width });
    page.cleanup();
  }
  await task.destroy();
  return out;
}

async function picture(file: Blob, as = file.type): Promise<{ src: string; ratio: number }> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return { src: c.toDataURL(as === "image/png" ? "image/png" : "image/jpeg", 0.88), ratio: c.height / c.width };
}

/** Turn dropped/picked files into page images stacked top to bottom starting at (x, y). */
export async function importFiles(files: Iterable<File>, x: number, y: number): Promise<ImageItem[]> {
  const items: ImageItem[] = [];
  let top = y;
  for (const f of files) {
    const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    if (!isPdf && !f.type.startsWith("image/")) continue;
    const pages = isPdf ? await pdfPages(f) : [await picture(f)];
    for (const p of pages) {
      const w = PAGE_W, h = Math.round(PAGE_W * p.ratio);
      items.push({ id: uid(), kind: "image", x, y: top, w, h, src: p.src });
      top += h + 40;
    }
  }
  return items;
}

/** A syllabus file for the AI: a PDF's text (or its first page as a picture if it's a scan), or a photo. */
export async function syllabusInput(file: File): Promise<{ text?: string; image?: string }> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await task.promise;
    let text = "";
    for (let n = 1; n <= Math.min(doc.numPages, 30) && text.length < 30_000; n++) {
      const c = await (await doc.getPage(n)).getTextContent();
      text += c.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : " ") : "")).join("") + "\n";
    }
    await task.destroy();
    if (text.trim().length > 150) return { text };
    const [first] = await pdfPages(file, 1); // scanned PDF: no text layer
    return first ? { image: first.src.split(",")[1] } : {};
  }
  return { image: (await picture(file, "image/jpeg")).src.split(",")[1] };
}
