import Phaser from "phaser";

export type BarricadeSpawnParams = {
  x: number;
  y: number;
  ttlMs?: number;
};

type BarricadeSprite = Phaser.Physics.Arcade.Image & { __barricade?: Barricade };

type Barricade = {
  sprite: BarricadeSprite;
  remainingMs: number;
  active: boolean;
};

export class BarricadePool {
  readonly group: Phaser.Physics.Arcade.StaticGroup;
  private readonly barricades: Barricade[] = [];
  private next = 0;

  constructor(scene: Phaser.Scene, textureKey: string, size = 28) {
    this.group = scene.physics.add.staticGroup();

    for (let i = 0; i < size; i++) {
      const sprite = scene.physics.add.staticImage(-9999, -9999, textureKey) as BarricadeSprite;
      sprite.setDepth(12);
      sprite.setActive(false);
      sprite.setVisible(false);

      const body = sprite.body;
      if (!body || !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
        throw new Error("Barricade must use a StaticBody");
      }
      body.setSize(34, 18, true);
      body.setOffset(0, 0);
      body.enable = false;

      const b: Barricade = { sprite, remainingMs: 0, active: false };
      sprite.__barricade = b;
      this.barricades.push(b);
      this.group.add(sprite);
    }
  }

  spawn(params: BarricadeSpawnParams): boolean {
    const ttlMs = params.ttlMs ?? 12_000;

    let b: Barricade | undefined;
    for (let tries = 0; tries < this.barricades.length; tries++) {
      const i = (this.next + tries) % this.barricades.length;
      if (!this.barricades[i].active) {
        b = this.barricades[i];
        this.next = (i + 1) % this.barricades.length;
        break;
      }
    }
    if (!b) return false;

    b.active = true;
    b.remainingMs = ttlMs;

    b.sprite.setPosition(params.x, params.y);
    b.sprite.setVisible(true);
    b.sprite.setActive(true);

    const body = b.sprite.body;
    if (body && body instanceof Phaser.Physics.Arcade.StaticBody) {
      body.enable = true;
      b.sprite.refreshBody();
    }
    return true;
  }

  spawnRoadblock(centerX: number, centerY: number, dirX: number, dirY: number, ttlMs = 14_000): void {
    const horizontalTravel = Math.abs(dirX) >= Math.abs(dirY);
    const offsets = [-48, -16, 16, 48];

    if (horizontalTravel) {
      for (const oy of offsets) this.spawn({ x: centerX, y: centerY + oy, ttlMs });
    } else {
      for (const ox of offsets) this.spawn({ x: centerX + ox, y: centerY, ttlMs });
    }
  }

  update(dtMs: number): void {
    for (const b of this.barricades) {
      if (!b.active) continue;
      b.remainingMs -= dtMs;
      if (b.remainingMs <= 0) this.deactivate(b);
    }
  }

  deactivateByGameObject(obj: Phaser.GameObjects.GameObject): void {
    const s = obj as BarricadeSprite;
    const b = s.__barricade;
    if (!b || !b.active) return;
    this.deactivate(b);
  }

  clear(): void {
    for (const b of this.barricades) {
      if (b.active) this.deactivate(b);
    }
  }

  activeCount(): number {
    let n = 0;
    for (const b of this.barricades) if (b.active) n++;
    return n;
  }

  private deactivate(b: Barricade): void {
    b.active = false;
    b.remainingMs = 0;

    const body = b.sprite.body;
    if (body && body instanceof Phaser.Physics.Arcade.StaticBody) {
      body.enable = false;
    }
    b.sprite.setActive(false);
    b.sprite.setVisible(false);
    b.sprite.setPosition(-9999, -9999);
    b.sprite.refreshBody();
  }
}

