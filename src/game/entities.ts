import Phaser from "phaser";
import { clamp, normalize } from "./types";
import { choose, randInt, type Rng } from "./random";
import { getTile, isGrass, isRoad, isSidewalk, randomSidewalkWorld, worldToTile, type WorldData } from "./world";
import type { RoadGraph } from "./roads";
import type { Vec2 } from "./types";

export class Player {
  sprite: Phaser.Physics.Arcade.Sprite;
  maxHp = 10;
  hp = 10;
  aimRad = 0;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    this.sprite = scene.physics.add.sprite(x, y, "player");
    this.sprite.setDepth(10);
    this.sprite.setCollideWorldBounds(true);
    const body = this.sprite.body;
    if (!body) {
      throw new Error("Player sprite is missing an Arcade body");
    }
    body.setSize(18, 18, true);
    body.setOffset(7, 10);
  }

  setVisible(v: boolean): void {
    this.sprite.setVisible(v);
    const body = this.sprite.body;
    if (body) body.enable = v;
  }

  reset(x: number, y: number): void {
    this.hp = this.maxHp;
    this.aimRad = 0;
    this.sprite.setPosition(x, y);
    this.sprite.setVelocity(0, 0);
    this.setVisible(true);
  }

  takeDamage(amount: number): void {
    this.hp = Math.max(0, this.hp - amount);
  }

  update(cursors: Controls, dt: number): void {
    const speed = 170;
    const body = this.sprite.body;
    if (!body) return;
    if (body instanceof Phaser.Physics.Arcade.StaticBody) return;

    const ix = (cursors.left ? -1 : 0) + (cursors.right ? 1 : 0);
    const iy = (cursors.up ? -1 : 0) + (cursors.down ? 1 : 0);
    const n = normalize(ix, iy);

    body.setVelocity(n.x * speed, n.y * speed);

    if (ix !== 0 || iy !== 0) {
      this.aimRad = Math.atan2(n.y, n.x);
    }
  }
}

export class Car {
  sprite: Phaser.Physics.Arcade.Sprite;

  // Arcade-ish car movement
  headingRad = 0; // where the car is facing
  speed = 0;

  maxHp = 12;
  hp = 12;
  dead = false;
  respawnMs = 0;

  constructor(scene: Phaser.Scene, x: number, y: number, textureKey = "car") {
    this.sprite = scene.physics.add.sprite(x, y, textureKey);
    this.sprite.setDepth(9);
    this.sprite.setCollideWorldBounds(true);
    const body = this.sprite.body;
    if (!body) {
      throw new Error("Car sprite is missing an Arcade body");
    }
    body.setSize(44, 24, true);
    body.setOffset(10, 18);
    this.sprite.setDamping(true);
    this.sprite.setDrag(0.9);
    this.sprite.setMaxVelocity(320);

    this.headingRad = 0;
    this.applyRotation();
  }

  applyRotation(): void {
    this.sprite.setRotation(this.headingRad);
  }

  stopNow(): void {
    this.speed = 0;
    const body = this.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
      body.setVelocity(0, 0);
    }
  }

  setPushable(value: boolean): void {
    this.sprite.setPushable(value);
  }

  reset(x: number, y: number): void {
    this.dead = false;
    this.respawnMs = 0;
    this.hp = this.maxHp;
    this.speed = 0;
    this.headingRad = 0;
    this.sprite.setPosition(x, y);
    this.sprite.setVelocity(0, 0);
    this.sprite.setAngularVelocity(0);
    this.sprite.setVisible(true);
    this.sprite.setActive(true);
    const body = this.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) body.enable = true;
    this.applyRotation();
  }

  takeDamage(amount: number): void {
    if (this.dead) return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) this.kill(5000);
  }

  kill(respawnMs: number): void {
    this.dead = true;
    this.respawnMs = respawnMs;
    const body = this.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
      body.stop();
      body.enable = false;
    }
    this.sprite.setVelocity(0, 0);
    this.sprite.setVisible(false);
    this.sprite.setActive(false);
  }

  updateDriving(input: Controls, dt: number): void {
    const body = this.sprite.body;
    if (!body) return;
    if (body instanceof Phaser.Physics.Arcade.StaticBody) return;
    if (this.dead) return;
    const dtSec = dt / 1000;

    const accel = 520;     // px/s^2
    const brake = 760;     // px/s^2
    const friction = 260;  // px/s^2
    const maxSpeed = 300;
    const turnRate = 2.8;  // rad/s (at speed)

    const forward = input.up ? 1 : 0;
    const backward = input.down ? 1 : 0;
    const steering = (input.left ? -1 : 0) + (input.right ? 1 : 0);
    const handbrake = input.brake ? 1 : 0;

    if (forward) this.speed += accel * dtSec;
    if (backward) this.speed -= accel * dtSec;

    // Brake key
    if (handbrake) {
      if (this.speed > 0) this.speed -= brake * dtSec;
      if (this.speed < 0) this.speed += brake * dtSec;
    }

    // Natural friction
    if (!forward && !backward) {
      if (this.speed > 0) this.speed -= friction * dtSec;
      if (this.speed < 0) this.speed += friction * dtSec;
      if (Math.abs(this.speed) < 10) this.speed = 0;
    }

    this.speed = clamp(this.speed, -maxSpeed * 0.6, maxSpeed);

    // Turning depends on speed (more speed -> stronger steering)
    const speedFactor = clamp(Math.abs(this.speed) / maxSpeed, 0, 1);
    this.headingRad += steering * turnRate * speedFactor * dtSec;

    // Apply velocity along heading
    const vx = Math.cos(this.headingRad) * this.speed;
    const vy = Math.sin(this.headingRad) * this.speed;

    body.setVelocity(vx, vy);

    // Rotate sprite to heading
    this.applyRotation();
  }
}

export type Controls = {
  up: boolean; down: boolean; left: boolean; right: boolean; brake: boolean;
};

export class Pedestrian {
  sprite: Phaser.Physics.Arcade.Sprite;
  maxHp = 3;
  hp = 3;
  dead = false;
  respawnMs = 0;

  private dir: Vec2 = { x: 1, y: 0 };
  private dirMs = 0;
  private stuckMs = 0;

  constructor(scene: Phaser.Scene, x: number, y: number, textureKey = "ped") {
    this.sprite = scene.physics.add.sprite(x, y, textureKey);
    this.sprite.setDepth(8);
    this.sprite.setCollideWorldBounds(true);
    this.sprite.setMaxVelocity(120);
    this.sprite.body?.setSize(16, 16, true);
  }

  reset(pos: Vec2): void {
    this.dead = false;
    this.respawnMs = 0;
    this.hp = this.maxHp;
    this.sprite.setPosition(pos.x, pos.y);
    this.sprite.setVelocity(0, 0);
    this.sprite.setVisible(true);
    this.sprite.setActive(true);
    const body = this.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) body.enable = true;
    this.pickNewDir(undefined);
  }

  takeDamage(amount: number): void {
    if (this.dead) return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) this.kill(4500);
  }

  kill(respawnMs: number): void {
    this.dead = true;
    this.respawnMs = respawnMs;
    const body = this.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
      body.stop();
      body.enable = false;
    }
    this.sprite.setVelocity(0, 0);
    this.sprite.setVisible(false);
    this.sprite.setActive(false);
  }

  update(dtMs: number, world: WorldData, rng: Rng): void {
    if (this.dead) {
      this.respawnMs -= dtMs;
      if (this.respawnMs <= 0) {
        this.reset(randomSidewalkWorld(world, rng));
      }
      return;
    }

    const body = this.sprite.body;
    if (!body || body instanceof Phaser.Physics.Arcade.StaticBody) return;

    this.dirMs -= dtMs;

    const blocked = body.blocked.left || body.blocked.right || body.blocked.up || body.blocked.down;
    const speed = 70;
    const velLen = Math.hypot(body.velocity.x, body.velocity.y);
    if (velLen < 4 && !blocked) this.stuckMs += dtMs;
    else this.stuckMs = 0;

    if (this.dirMs <= 0 || blocked || this.stuckMs > 900) {
      this.pickNewDir(world, rng);
      this.stuckMs = 0;
    }

    body.setVelocity(this.dir.x * speed, this.dir.y * speed);
  }

  private pickNewDir(world: WorldData | undefined, rng?: Rng): void {
    const dirs: Vec2[] = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: -1 }
    ];
    if (!rng) {
      this.dir = dirs[0];
      this.dirMs = 1200;
      return;
    }

    // Prefer directions that keep us on sidewalks/grass.
    const look = 20;
    const preferred: Vec2[] = [];
    const fallback: Vec2[] = [];

    if (world) {
      for (const d of dirs) {
        const tpos = worldToTile(this.sprite.x + d.x * look, this.sprite.y + d.y * look);
        const t = getTile(world, tpos.x, tpos.y);
        if (isSidewalk(t) || isGrass(t)) preferred.push(d);
        else if (isRoad(t)) fallback.push(d);
      }
    }

    const choices = preferred.length > 0 ? preferred : (fallback.length > 0 ? fallback : dirs);
    this.dir = choose(rng, choices);
    this.dirMs = randInt(rng, 900, 2600);
  }
}

export class TrafficCar extends Car {
  targetNode = 0;
  private stuckMs = 0;
  private lastDist2 = Number.POSITIVE_INFINITY;
  private yieldMs = 0;

  constructor(scene: Phaser.Scene, x: number, y: number, textureKey = "car") {
    super(scene, x, y, textureKey);
    this.maxHp = 6;
    this.hp = 6;
  }

  requestYield(ms: number): void {
    this.yieldMs = Math.max(this.yieldMs, ms);
  }

  isYielding(): boolean {
    return this.yieldMs > 0;
  }

  updateAi(dtMs: number, graph: RoadGraph, rng: Rng): void {
    if (this.dead) {
      this.respawnMs -= dtMs;
      if (this.respawnMs <= 0) {
        const spawnNode = Math.floor(rng() * graph.nodes.length);
        const p = graph.nodes[spawnNode]?.world;
        if (p) {
          this.reset(p.x, p.y);
          this.targetNode = spawnNode;
          this.pickNextNode(graph, rng);
        }
      }
      return;
    }

    if (this.yieldMs > 0) {
      this.yieldMs -= dtMs;
      this.stopNow();
      return;
    }

    const target = graph.nodes[this.targetNode]?.world;
    if (!target) return;

    const dx = target.x - this.sprite.x;
    const dy = target.y - this.sprite.y;
    const dist2 = dx * dx + dy * dy;

    if (dist2 < 70 * 70) {
      this.pickNextNode(graph, rng);
      this.lastDist2 = Number.POSITIVE_INFINITY;
      this.stuckMs = 0;
      return;
    }

    // Stuck detection: if we're not getting closer for a while, re-route.
    if (dist2 > this.lastDist2 - 6) this.stuckMs += dtMs;
    else this.stuckMs = 0;
    this.lastDist2 = dist2;
    if (this.stuckMs > 1500) {
      this.pickNextNode(graph, rng);
      this.stuckMs = 0;
      this.lastDist2 = Number.POSITIVE_INFINITY;
      return;
    }

    const desiredAngle = Math.atan2(dy, dx);
    const delta = Phaser.Math.Angle.Wrap(desiredAngle - this.headingRad);

    const desiredSpeed = 220;
    const speedAbs = Math.abs(this.speed);

    const controls: Controls = {
      up: speedAbs < desiredSpeed,
      down: false,
      left: delta < -0.12,
      right: delta > 0.12,
      brake: speedAbs > 210 && Math.abs(delta) > 0.9
    };

    this.updateDriving(controls, dtMs);
  }

  pickNextNode(graph: RoadGraph, rng: Rng): void {
    const n = graph.nodes[this.targetNode];
    if (!n || n.neighbors.length === 0) {
      this.targetNode = Math.floor(rng() * graph.nodes.length);
      return;
    }
    this.targetNode = choose(rng, n.neighbors);
  }
}

export type PoliceState = "patrol" | "chase";

export class PoliceCar extends TrafficCar {
  state: PoliceState = "patrol";
  private nextShotMs = 0;
  private homeNodes: number[] = [];
  private homeSet = new Set<number>();
  private restrictHome = false;
  shootCooldownMs = 420;
  shootRangePx = 520;

  constructor(scene: Phaser.Scene, x: number, y: number, textureKey = "policeCar") {
    super(scene, x, y, textureKey);
    this.maxHp = 12;
    this.hp = 12;
  }

  setHomeNodes(nodeIndices: number[], rng: Rng): void {
    this.homeNodes = [...nodeIndices];
    this.homeSet = new Set(this.homeNodes);
    if (this.homeNodes.length > 0 && !this.homeSet.has(this.targetNode)) {
      this.targetNode = choose(rng, this.homeNodes);
    }
  }

  override pickNextNode(graph: RoadGraph, rng: Rng): void {
    if (this.restrictHome && this.homeNodes.length > 0) {
      const n = graph.nodes[this.targetNode];
      const allowed = n?.neighbors.filter((i) => this.homeSet.has(i)) ?? [];
      if (allowed.length > 0) {
        this.targetNode = choose(rng, allowed);
        return;
      }
      this.targetNode = choose(rng, this.homeNodes);
      return;
    }
    super.pickNextNode(graph, rng);
  }

  updatePolice(dtMs: number, nowMs: number, wanted: boolean, graph: RoadGraph, rng: Rng, targetWorld: Vec2): { shoot: boolean; angleRad: number } {
    if (this.dead) {
      this.respawnMs -= dtMs;
      if (this.respawnMs <= 0) {
        const spawnNode = this.homeNodes.length > 0 ? choose(rng, this.homeNodes) : Math.floor(rng() * graph.nodes.length);
        const p = graph.nodes[spawnNode]?.world;
        if (p) {
          this.reset(p.x, p.y);
          this.targetNode = spawnNode;
          this.pickNextNode(graph, rng);
        }
      }
      return { shoot: false, angleRad: 0 };
    }

    this.state = wanted ? "chase" : "patrol";

    if (this.state === "patrol") {
      this.restrictHome = true;
      this.updateAi(dtMs, graph, rng);
      this.restrictHome = false;
      return { shoot: false, angleRad: 0 };
    }

    // Chase: steer directly to the target.
    const dxT = targetWorld.x - this.sprite.x;
    const dyT = targetWorld.y - this.sprite.y;
    const distToTarget = Math.hypot(dxT, dyT);

    // When far away, chase via the nearest road intersection to reduce getting stuck in blocks.
    let navTarget = targetWorld;
    if (distToTarget > 420) {
      let bestI = 0;
      let bestD2 = Number.POSITIVE_INFINITY;
      for (let i = 0; i < graph.nodes.length; i++) {
        const p = graph.nodes[i].world;
        const dx = p.x - targetWorld.x;
        const dy = p.y - targetWorld.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestI = i;
        }
      }
      navTarget = graph.nodes[bestI]?.world ?? targetWorld;
    }

    const dx = navTarget.x - this.sprite.x;
    const dy = navTarget.y - this.sprite.y;
    const dist = Math.hypot(dx, dy);

    const desiredAngle = Math.atan2(dy, dx);
    const delta = Phaser.Math.Angle.Wrap(desiredAngle - this.headingRad);
    const speedAbs = Math.abs(this.speed);

    const controls: Controls = {
      up: dist > 90,
      down: dist < 80,
      left: delta < -0.12,
      right: delta > 0.12,
      brake: speedAbs > 230 && Math.abs(delta) > 1.0
    };
    this.updateDriving(controls, dtMs);

    const canShoot = distToTarget < this.shootRangePx && nowMs >= this.nextShotMs;
    if (!canShoot) return { shoot: false, angleRad: 0 };

    this.nextShotMs = nowMs + this.shootCooldownMs;
    return { shoot: true, angleRad: Math.atan2(dyT, dxT) };
  }
}

export class PoliceOfficer {
  sprite: Phaser.Physics.Arcade.Sprite;
  maxHp = 6;
  hp = 6;
  dead = false;
  respawnMs = 0;
  deployed = false;

  private nextShotMs = 0;
  shootCooldownMs = 520;
  shootRangePx = 520;
  moveSpeed = 130;
  stopDistPx = 90;

  constructor(scene: Phaser.Scene, x: number, y: number, textureKey = "cop") {
    this.sprite = scene.physics.add.sprite(x, y, textureKey);
    this.sprite.setDepth(8);
    this.sprite.setCollideWorldBounds(true);
    this.sprite.setMaxVelocity(160);
    this.sprite.body?.setSize(16, 16, true);

    this.stow();
  }

  resetStowed(x: number, y: number): void {
    this.hp = this.maxHp;
    this.dead = false;
    this.respawnMs = 0;
    this.nextShotMs = 0;
    this.sprite.setPosition(x, y);
    this.stow();
  }

  deployAt(x: number, y: number, nowMs: number): void {
    if (this.dead) return;
    this.deployed = true;
    this.sprite.setPosition(x, y);
    this.sprite.setActive(true);
    this.sprite.setVisible(true);
    const body = this.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
      body.enable = true;
      body.setVelocity(0, 0);
    }
    this.nextShotMs = nowMs + 250;
  }

  stow(): void {
    this.deployed = false;
    const body = this.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
      body.stop();
      body.enable = false;
    }
    this.sprite.setVelocity(0, 0);
    this.sprite.setActive(false);
    this.sprite.setVisible(false);
  }

  takeDamage(amount: number): void {
    if (this.dead) return;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) this.kill(6500);
  }

  kill(respawnMs: number): void {
    this.dead = true;
    this.respawnMs = respawnMs;
    this.stow();
  }

  tickRespawn(dtMs: number): boolean {
    if (!this.dead) return false;
    this.respawnMs -= dtMs;
    if (this.respawnMs > 0) return false;
    this.dead = false;
    this.hp = this.maxHp;
    return true;
  }

  updateOnFoot(
    dtMs: number,
    nowMs: number,
    targetWorld: Vec2
  ): { shoot: boolean; angleRad: number } {
    if (this.dead || !this.deployed) return { shoot: false, angleRad: 0 };

    const body = this.sprite.body;
    if (!body || body instanceof Phaser.Physics.Arcade.StaticBody) return { shoot: false, angleRad: 0 };

    const dx = targetWorld.x - this.sprite.x;
    const dy = targetWorld.y - this.sprite.y;
    const dist = Math.hypot(dx, dy);
    const dir = normalize(dx, dy);

    if (dist > this.stopDistPx) body.setVelocity(dir.x * this.moveSpeed, dir.y * this.moveSpeed);
    else body.setVelocity(0, 0);

    if (dist < this.shootRangePx && nowMs >= this.nextShotMs) {
      this.nextShotMs = nowMs + this.shootCooldownMs;
      return { shoot: true, angleRad: Math.atan2(dy, dx) };
    }

    return { shoot: false, angleRad: 0 };
  }
}

export class Helicopter {
  sprite: Phaser.GameObjects.Image;
  active = false;
  private nextShotMs = 0;
  shootCooldownMs = 220;
  shootRangePx = 700;

  constructor(scene: Phaser.Scene, x: number, y: number, textureKey = "heli") {
    this.sprite = scene.add.image(x, y, textureKey);
    this.sprite.setDepth(30);
    this.sprite.setVisible(false);
    this.sprite.setActive(false);
  }

  setActive(value: boolean): void {
    this.active = value;
    this.sprite.setVisible(value);
    this.sprite.setActive(value);
  }

  reset(x: number, y: number): void {
    this.sprite.setPosition(x, y);
    this.nextShotMs = 0;
  }

  updateFollow(dtMs: number, nowMs: number, targetWorld: Vec2, allowShoot: boolean): { shoot: boolean; angleRad: number } {
    if (!this.active) return { shoot: false, angleRad: 0 };

    const lerp = 1 - Math.pow(0.001, dtMs / 16.666);
    const desiredOffset = { x: -140, y: -120 };
    const tx = targetWorld.x + desiredOffset.x;
    const ty = targetWorld.y + desiredOffset.y;
    this.sprite.x += (tx - this.sprite.x) * lerp;
    this.sprite.y += (ty - this.sprite.y) * lerp;

    const dx = targetWorld.x - this.sprite.x;
    const dy = targetWorld.y - this.sprite.y;
    const dist = Math.hypot(dx, dy);
    if (!allowShoot) return { shoot: false, angleRad: 0 };
    if (dist > this.shootRangePx) return { shoot: false, angleRad: 0 };
    if (nowMs < this.nextShotMs) return { shoot: false, angleRad: 0 };

    this.nextShotMs = nowMs + this.shootCooldownMs;
    return { shoot: true, angleRad: Math.atan2(dy, dx) };
  }
}

export class Tank extends PoliceCar {
  constructor(scene: Phaser.Scene, x: number, y: number, textureKey = "tank") {
    super(scene, x, y, textureKey);
    this.maxHp = 40;
    this.hp = 40;
    this.sprite.setMaxVelocity(220);
    this.sprite.setDrag(0.92);
    this.sprite.body?.setSize(62, 34, true);
    this.sprite.body?.setOffset(1, 9);
    this.shootCooldownMs = 850;
    this.shootRangePx = 820;
  }

  override updateDriving(input: Controls, dt: number): void {
    const body = this.sprite.body;
    if (!body) return;
    if (body instanceof Phaser.Physics.Arcade.StaticBody) return;
    if (this.dead) return;
    const dtSec = dt / 1000;

    const accel = 320;     // px/s^2
    const brake = 520;     // px/s^2
    const friction = 180;  // px/s^2
    const maxSpeed = 190;
    const turnRate = 1.7;  // rad/s (at speed)

    const forward = input.up ? 1 : 0;
    const backward = input.down ? 1 : 0;
    const steering = (input.left ? -1 : 0) + (input.right ? 1 : 0);
    const handbrake = input.brake ? 1 : 0;

    if (forward) this.speed += accel * dtSec;
    if (backward) this.speed -= accel * dtSec;

    if (handbrake) {
      if (this.speed > 0) this.speed -= brake * dtSec;
      if (this.speed < 0) this.speed += brake * dtSec;
    }

    if (!forward && !backward) {
      if (this.speed > 0) this.speed -= friction * dtSec;
      if (this.speed < 0) this.speed += friction * dtSec;
      if (Math.abs(this.speed) < 8) this.speed = 0;
    }

    this.speed = clamp(this.speed, -maxSpeed * 0.35, maxSpeed);

    const speedFactor = clamp(Math.abs(this.speed) / maxSpeed, 0, 1);
    this.headingRad += steering * turnRate * speedFactor * dtSec;

    const vx = Math.cos(this.headingRad) * this.speed;
    const vy = Math.sin(this.headingRad) * this.speed;
    body.setVelocity(vx, vy);
    this.applyRotation();
  }
}
