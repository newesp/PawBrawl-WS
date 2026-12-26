import { Assets, type Spritesheet, type Texture } from 'pixi.js';
import { BRAWLER_CONFIGS } from '@pawbrawl/core';

export class AssetManager {
  private readonly textures = new Map<string, Texture>();
  private loaded = false;

  async load(onProgress?: (progress: number) => void): Promise<void> {
    if (this.loaded) {
      onProgress?.(1);
      return;
    }

    onProgress?.(0.15);
    const sheet = await Assets.load<Spritesheet>('assets/brawlers-atlas.json');
    onProgress?.(0.85);

    for (const cfg of BRAWLER_CONFIGS) {
      const tex = sheet.textures[cfg.slug];
      if (tex) {
        this.textures.set(cfg.slug, tex);
      }
    }

    this.loaded = true;
    onProgress?.(1);
  }

  getBrawlerTexture(slug: string): Texture | undefined {
    return this.textures.get(slug);
  }
}
