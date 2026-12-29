import Phaser from "phaser";

export type BulletFaction = "player" | "police";

export type BulletFireParams = {
  x: number;
  y: number;
  angleRad: number;
  faction: BulletFaction;
  speed?: number;
  damage?: number;
  lifeMs?: number;
};

type BulletSprite = Phaser.Physics.Arcade.Image & { __bullet?: Bullet };

type Bullet = {
  sprite: BulletSprite;
  faction: BulletFaction;
  damage: number;
  remainingMs: number;
  active: boolean;
};

export class BulletPool {
  readonly group: Phaser.Physics.Arcade.Group;
  private readonly bullets: Bullet[] = [];
  private next = 0;

  constructor(scene: Phaser.Scene, textureKey: string, size = 160) {
    this.group = scene.physics.add.group({ allowGravity: false });

    for (let i = 0; i < size; i++) {
      const sprite = scene.physics.add.image(-9999, -9999, textureKey) as BulletSprite;
      sprite.setDepth(50);
      sprite.setActive(false);
      sprite.setVisible(false);
      sprite.setCollideWorldBounds(true);

      const body = sprite.body;
      if (!body || body instanceof Phaser.Physics.Arcade.StaticBody) {
        throw new Error("Bullet body misconfigured");
      }
      body.onWorldBounds = true;
      body.setAllowGravity(false);
      body.setSize(6, 6, true);

      const bullet: Bullet = {
        sprite,
        faction: "player",
        damage: 1,
        remainingMs: 0,
        active: false
      };
      sprite.__bullet = bullet;
      this.bullets.push(bullet);
      this.group.add(sprite);
      body.enable = false;
    }

    scene.physics.world.on("worldbounds", (body: Phaser.Physics.Arcade.Body) => {
      const go = body.gameObject as BulletSprite | null;
      const bullet = go?.__bullet;
      if (!bullet || !bullet.active) return;
      this.deactivate(bullet);
    });
  }

  fire(params: BulletFireParams): void {
    const speed = params.speed ?? 760;
    const damage = params.damage ?? 1;
    const lifeMs = params.lifeMs ?? 900;

    let bullet: Bullet | undefined;
    for (let tries = 0; tries < this.bullets.length; tries++) {
      const i = (this.next + tries) % this.bullets.length;
      if (!this.bullets[i].active) {
        bullet = this.bullets[i];
        this.next = (i + 1) % this.bullets.length;
        break;
      }
    }
    if (!bullet) return;

    bullet.active = true;
    bullet.faction = params.faction;
    bullet.damage = damage;
    bullet.remainingMs = lifeMs;

    const s = bullet.sprite;
    s.setPosition(params.x, params.y);
    s.setRotation(params.angleRad);
    s.setActive(true);
    s.setVisible(true);

    const body = s.body;
    if (!body || body instanceof Phaser.Physics.Arcade.StaticBody) return;
    body.enable = true;
    body.setVelocity(Math.cos(params.angleRad) * speed, Math.sin(params.angleRad) * speed);
  }

  update(dtMs: number): void {
    for (const b of this.bullets) {
      if (!b.active) continue;
      b.remainingMs -= dtMs;
      if (b.remainingMs <= 0) this.deactivate(b);
    }
  }

  deactivateByGameObject(obj: Phaser.GameObjects.GameObject): void {
    const sprite = obj as BulletSprite;
    const bullet = sprite.__bullet;
    if (!bullet || !bullet.active) return;
    this.deactivate(bullet);
  }

  clear(): void {
    for (const b of this.bullets) {
      if (b.active) this.deactivate(b);
    }
  }

  private deactivate(b: Bullet): void {
    b.active = false;
    b.remainingMs = 0;
    const s = b.sprite;

    const body = s.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
      body.stop();
      body.enable = false;
    }

    s.setActive(false);
    s.setVisible(false);
    s.setPosition(-9999, -9999);
  }
}

