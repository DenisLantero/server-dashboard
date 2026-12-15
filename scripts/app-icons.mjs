// Render the brand from its SVG source. Android applies its own launcher mask.
import { readFile } from "node:fs/promises";
import sharp from "sharp";

const source = await readFile("src/app/icon.svg", "utf8");
const render = (file, size, svg) =>
  sharp(Buffer.from(svg), { density: 288 })
    .resize(size, size)
    .flatten({ background: "#121217" })
    .png()
    .toFile(file);

for (const size of [192, 512]) {
  await render(`public/app-${size}.png`, size, source);
  const maskable = size === 192 ? "app-maskable-192" : "app-maskable";
  await render(
    `public/${maskable}.png`,
    size,
    source.replace("scale(.80)", "scale(.74)"),
  );
}
await render("src/app/apple-icon.png", 180, source);
