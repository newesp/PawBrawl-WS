import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const tempDir = path.join(rootDir, 'temp');
const manifestPath = path.join(tempDir, 'manifest.json');
const outDir = path.join(rootDir, 'apps', 'client', 'public', 'assets');

const CELL_SIZE = 160;
const ATLAS_IMAGE_NAME = 'brawlers-atlas.png';
const ATLAS_JSON_NAME = 'brawlers-atlas.json';

async function main() {
  const rawManifest = await fs.readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(rawManifest);
  const characters = manifest.characters;
  if (!Array.isArray(characters) || characters.length === 0) {
    throw new Error('Manifest has no characters array.');
  }

  characters.sort((a, b) => a.id - b.id);
  const atlasWidth = CELL_SIZE * characters.length;
  const atlasHeight = CELL_SIZE;

  const composites = [];
  const frames = {};

  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i];
    const sourceFile = ch.poses?.run1;
    if (!sourceFile) {
      throw new Error(`Character ${ch.slug} is missing poses.run1.`);
    }
    const inputPath = path.join(tempDir, sourceFile);
    const cellBuffer = await sharp(inputPath)
      .resize(CELL_SIZE, CELL_SIZE, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();

    const x = i * CELL_SIZE;
    composites.push({ input: cellBuffer, left: x, top: 0 });

    frames[ch.slug] = {
      frame: { x, y: 0, w: CELL_SIZE, h: CELL_SIZE },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: CELL_SIZE, h: CELL_SIZE },
      sourceSize: { w: CELL_SIZE, h: CELL_SIZE },
      anchor: { x: 0.5, y: 0.85 },
    };
  }

  await fs.mkdir(outDir, { recursive: true });
  const atlasPngPath = path.join(outDir, ATLAS_IMAGE_NAME);
  const atlasJsonPath = path.join(outDir, ATLAS_JSON_NAME);

  await sharp({
    create: {
      width: atlasWidth,
      height: atlasHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(composites)
    .png({
      compressionLevel: 9,
      palette: true,
      quality: 85,
      effort: 10,
    })
    .toFile(atlasPngPath);

  const atlasJson = {
    frames,
    meta: {
      app: 'pawbrawl-pack-atlas',
      version: '1.0',
      image: ATLAS_IMAGE_NAME,
      format: 'RGBA8888',
      size: { w: atlasWidth, h: atlasHeight },
      scale: '1',
    },
  };

  await fs.writeFile(atlasJsonPath, `${JSON.stringify(atlasJson, null, 2)}\n`, 'utf8');

  const stat = await fs.stat(atlasPngPath);
  const kb = (stat.size / 1024).toFixed(1);
  console.log(
    `Packed ${characters.length} brawlers into ${atlasPngPath} (${atlasWidth}x${atlasHeight}, ${kb} KB)`,
  );
  if (stat.size > 150 * 1024) {
    console.warn(`Warning: atlas exceeds 150 KB budget (${kb} KB).`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
