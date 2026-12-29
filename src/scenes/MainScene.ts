import Phaser from "phaser";
import { BarricadePool } from "../game/barricades";
import { BulletPool, type BulletFaction } from "../game/bullets";
import { Car, type Controls, Helicopter, Pedestrian, Player, PoliceCar, PoliceOfficer, Tank, TrafficCar } from "../game/entities";
import { buildRoadGraph, type RoadGraph } from "../game/roads";
import { createRng, randInt, type Rng } from "../game/random";
import type { Vec2 } from "../game/types";
import { type WantedStars, WantedSystem } from "../game/wanted";
import {
  buildMergedCollisionBodies,
  createChunkLayer,
  generateLargeCity,
  getTile,
  isSolid,
  randomRoadWorld,
  randomSidewalkWorld,
  TILE,
  type ChunkLayer,
  type WorldData,
  worldToTile
} from "../game/world";

type EntitySprite = Phaser.GameObjects.GameObject & { __entity?: unknown };
type BulletSprite = Phaser.Physics.Arcade.Image & { __bullet?: { faction: BulletFaction; damage: number; active: boolean } };

type LawKind = "police" | "swat" | "fbi" | "army" | "tank";

type LawUnit = {
  kind: LawKind;
  minStars: WantedStars;
  car: PoliceCar;
  officers: PoliceOfficer[];
  enabled: boolean;
  spawnWorld: Vec2;
  bulletSpeed: number;
  bulletDamage: number;
  burst: number;
  spreadRad: number;
};

export class MainScene extends Phaser.Scene {
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: {
    W: Phaser.Input.Keyboard.Key;
    A: Phaser.Input.Keyboard.Key;
    S: Phaser.Input.Keyboard.Key;
    D: Phaser.Input.Keyboard.Key;
    E: Phaser.Input.Keyboard.Key;
    SPACE: Phaser.Input.Keyboard.Key;
    F: Phaser.Input.Keyboard.Key;
  };

  private world!: WorldData;
  private chunks!: ChunkLayer;
  private obstacles!: Phaser.Physics.Arcade.StaticGroup;
  private collisionRects = 0;

  private rng!: Rng;
  private roadGraph!: RoadGraph;
  private policeHomeNodes: number[] = [];

  private bullets!: BulletPool;
  private wanted!: WantedSystem;

  private player!: Player;
  private playerCar!: Car;
  private activeCar!: Car;
  private inCar = false;

  private pedestrians: Pedestrian[] = [];
  private civilianCars: TrafficCar[] = [];
  private lawUnits: LawUnit[] = [];
  private heli!: Helicopter;
  private lastStars: WantedStars = 0;
  private lastRoadblockMs = 0;

  private pedGroup!: Phaser.Physics.Arcade.Group;
  private civCarGroup!: Phaser.Physics.Arcade.Group;
  private lawCarGroup!: Phaser.Physics.Arcade.Group;
  private lawOfficerGroup!: Phaser.Physics.Arcade.Group;

  private barricades!: BarricadePool;

  private weaponPickup!: Phaser.Physics.Arcade.Image;
  private hasPistol = false;
  private nextPlayerShotMs = 0;

  private wastedUntilMs = 0;
  private wastedText!: Phaser.GameObjects.Text;
  private bustedUntilMs = 0;
  private bustedText!: Phaser.GameObjects.Text;
  private arrestHoldMs = 0;

  private helpText!: Phaser.GameObjects.Text;
  private ramCooldownMs = 0;

  constructor() {
    super("MainScene");
  }

  preload(): void {
    this.createTextures();
  }

  create(): void {
    this.world = generateLargeCity();
    this.rng = createRng(this.world.seed ^ 0x9e3779b9);
    this.roadGraph = buildRoadGraph(this.world);

    this.chunks = createChunkLayer(this, this.world);

    // Setup world bounds
    const wPx = this.world.width * TILE;
    const hPx = this.world.height * TILE;
    this.physics.world.setBounds(0, 0, wPx, hPx);

    // Collisions (merged rectangles)
    const merged = buildMergedCollisionBodies(this, this.world);
    this.obstacles = merged.group;
    this.collisionRects = merged.rectCount;

    // Entities: player + player car
    this.player = new Player(this, this.world.spawns.player.x, this.world.spawns.player.y);
    this.playerCar = new Car(this, this.world.spawns.car.x, this.world.spawns.car.y, "car");
    this.activeCar = this.playerCar;
    (this.player.sprite as EntitySprite).__entity = this.player;
    (this.playerCar.sprite as EntitySprite).__entity = this.playerCar;
    this.playerCar.setPushable(false); // don't let the player shove the parked car around

    this.physics.add.collider(this.player.sprite, this.obstacles);
    this.physics.add.collider(this.playerCar.sprite, this.obstacles);
    this.physics.add.collider(this.playerCar.sprite, this.player.sprite);

    // Groups
    this.pedGroup = this.physics.add.group();
    this.civCarGroup = this.physics.add.group();
    this.lawCarGroup = this.physics.add.group();
    this.lawOfficerGroup = this.physics.add.group();

    this.physics.add.collider(this.pedGroup, this.obstacles);
    this.physics.add.collider(this.civCarGroup, this.obstacles);
    this.physics.add.collider(this.lawCarGroup, this.obstacles);
    this.physics.add.collider(this.lawOfficerGroup, this.obstacles);
    this.physics.add.collider(this.player.sprite, this.lawOfficerGroup);

    // Spawn NPCs
    this.spawnPedestrians(24);
    this.spawnCivilianCars(9);
    this.spawnLawUnits();

    // Helicopter (enabled at 3+ stars)
    this.heli = new Helicopter(this, this.world.policeStation.entranceWorld.x, this.world.policeStation.entranceWorld.y, "heli");
    this.heli.setActive(false);

    // Vehicle collisions + blocking + hijack setup
    this.physics.add.collider(this.playerCar.sprite, this.pedGroup, (car, npc) => this.onCarHitsPed(car as Phaser.GameObjects.GameObject, npc as Phaser.GameObjects.GameObject));
    this.physics.add.collider(this.playerCar.sprite, this.lawOfficerGroup, (car, npc) => this.onCarHitsPed(car as Phaser.GameObjects.GameObject, npc as Phaser.GameObjects.GameObject));
    this.physics.add.collider(this.playerCar.sprite, this.civCarGroup, (a, b) => this.onCarsCollide(a as Phaser.GameObjects.GameObject, b as Phaser.GameObjects.GameObject));
    this.physics.add.collider(this.playerCar.sprite, this.lawCarGroup, (a, b) => this.onCarsCollide(a as Phaser.GameObjects.GameObject, b as Phaser.GameObjects.GameObject));

    // If the player blocks traffic on foot, they yield.
    this.physics.add.collider(this.player.sprite, this.civCarGroup, (_p, car) => this.onPlayerBlocksTrafficCar(car as Phaser.GameObjects.GameObject));

    // If the player hijacks a civilian car, these colliders enable run-overs and car impacts.
    this.physics.add.collider(this.civCarGroup, this.pedGroup, (car, npc) => this.onCarHitsPed(car as Phaser.GameObjects.GameObject, npc as Phaser.GameObjects.GameObject));
    this.physics.add.collider(this.civCarGroup, this.lawOfficerGroup, (car, npc) => this.onCarHitsPed(car as Phaser.GameObjects.GameObject, npc as Phaser.GameObjects.GameObject));
    this.physics.add.collider(this.civCarGroup, this.civCarGroup, (a, b) => this.onCarsCollide(a as Phaser.GameObjects.GameObject, b as Phaser.GameObjects.GameObject));
    this.physics.add.collider(this.civCarGroup, this.lawCarGroup, (a, b) => this.onCarsCollide(a as Phaser.GameObjects.GameObject, b as Phaser.GameObjects.GameObject));

    // Weapon pickup near spawn (sidewalk)
    this.weaponPickup = this.physics.add.image(this.world.spawns.weapon.x, this.world.spawns.weapon.y, "pistol");
    this.weaponPickup.setImmovable(true);
    this.weaponPickup.setDepth(20);
    this.weaponPickup.body?.setSize(18, 10, true);

    this.physics.add.overlap(this.player.sprite, this.weaponPickup, () => {
      if (this.hasPistol) return;
      if (this.inCar) return;
      this.hasPistol = true;
      this.weaponPickup.setVisible(false);
      const body = this.weaponPickup.body;
      if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) body.enable = false;
    });

    // Bullets (pooled)
    this.bullets = new BulletPool(this, "bullet", 520);
    this.physics.add.collider(this.bullets.group, this.obstacles, (b) => {
      this.bullets.deactivateByGameObject(b as Phaser.GameObjects.GameObject);
    });

    // Roadblocks (pooled static barricades)
    this.barricades = new BarricadePool(this, "barricade", 32);
    this.physics.add.collider(this.player.sprite, this.barricades.group);
    this.physics.add.collider(this.playerCar.sprite, this.barricades.group);
    this.physics.add.collider(this.civCarGroup, this.barricades.group);
    this.physics.add.collider(this.lawCarGroup, this.barricades.group);
    this.physics.add.collider(this.lawOfficerGroup, this.barricades.group);
    this.physics.add.collider(this.bullets.group, this.barricades.group, (b) => {
      this.bullets.deactivateByGameObject(b as Phaser.GameObjects.GameObject);
    });

    // Bullet damage overlaps
    this.physics.add.overlap(this.bullets.group, this.pedGroup, (b, t) => this.onBulletHits(b as Phaser.GameObjects.GameObject, t as Phaser.GameObjects.GameObject));
    this.physics.add.overlap(this.bullets.group, this.civCarGroup, (b, t) => this.onBulletHits(b as Phaser.GameObjects.GameObject, t as Phaser.GameObjects.GameObject));
    this.physics.add.overlap(this.bullets.group, this.lawCarGroup, (b, t) => this.onBulletHits(b as Phaser.GameObjects.GameObject, t as Phaser.GameObjects.GameObject));
    this.physics.add.overlap(this.bullets.group, this.lawOfficerGroup, (b, t) => this.onBulletHits(b as Phaser.GameObjects.GameObject, t as Phaser.GameObjects.GameObject));
    this.physics.add.overlap(this.bullets.group, this.player.sprite, (b, t) => this.onBulletHits(b as Phaser.GameObjects.GameObject, t as Phaser.GameObjects.GameObject));
    this.physics.add.overlap(this.bullets.group, this.playerCar.sprite, (b, t) => this.onBulletHits(b as Phaser.GameObjects.GameObject, t as Phaser.GameObjects.GameObject));

    // Wanted / law behavior
    this.wanted = new WantedSystem({
      calmAfterMs: 12_000,
      escapeDistancePx: 1200,
      escapeAfterMs: 8000,
      decayStepMs: 4200
    });

    // Input
    const keyboard = this.input.keyboard;
    if (!keyboard) throw new Error("Keyboard plugin not available");

    this.cursors = keyboard.createCursorKeys();
    this.keys = {
      W: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W),
      A: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A),
      S: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S),
      D: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D),
      E: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.E),
      SPACE: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
      F: keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.F)
    };

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      this.tryFirePlayer(pointer);
    });

    // Camera follows player initially
    this.cameras.main.setBounds(0, 0, wPx, hPx);
    this.cameras.main.startFollow(this.player.sprite, true, 0.12, 0.12);

    // Police station label
    this.add.text(this.world.policeStation.labelWorld.x, this.world.policeStation.labelWorld.y, "POLICE", {
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, monospace",
      fontSize: "18px",
      color: "#d6e8ff",
      backgroundColor: "rgba(0,0,0,0.45)",
      padding: { x: 8, y: 6 }
    }).setOrigin(0.5).setDepth(5);

    // HUD
    this.helpText = this.add.text(12, 12, "", {
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, monospace",
      fontSize: "12px",
      color: "#eaeaea",
      backgroundColor: "rgba(0,0,0,0.35)",
      padding: { x: 8, y: 6 }
    }).setScrollFactor(0).setDepth(200);

    this.wastedText = this.add.text(480, 270, "DEFEATED", {
      fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial",
      fontSize: "76px",
      color: "#ff5a5a",
      fontStyle: "bold",
      stroke: "#000000",
      strokeThickness: 10
    }).setOrigin(0.5).setScrollFactor(0).setDepth(999).setVisible(false);

    this.bustedText = this.add.text(480, 270, "ARRESTED", {
      fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial",
      fontSize: "72px",
      color: "#ffd24a",
      fontStyle: "bold",
      stroke: "#000000",
      strokeThickness: 10
    }).setOrigin(0.5).setScrollFactor(0).setDepth(999).setVisible(false);

    this.updateHud();
  }

  update(timeMs: number, dtMs: number): void {
    this.chunks.updateCulling(this.cameras.main);
    this.bullets.update(dtMs);
    this.barricades.update(dtMs);

    if (this.player.hp <= 0 && timeMs > this.wastedUntilMs) {
      this.onWasted(timeMs);
    }

    if (timeMs < this.wastedUntilMs) {
      this.updateHud();
      return;
    }

    if (timeMs < this.bustedUntilMs) {
      this.updateHud();
      return;
    }

    // Enter/Exit car
    if (Phaser.Input.Keyboard.JustDown(this.keys.E)) {
      if (this.inCar) this.exitCar();
      else this.tryEnterCar();
    }

    // Player controls
    const input = this.readControls();
    if (this.inCar) this.activeCar.updateDriving(input, dtMs);
    else this.player.update(input, dtMs);

    // Player shooting
    if (Phaser.Input.Keyboard.JustDown(this.keys.F)) {
      this.tryFirePlayer();
    }

    // NPC updates
    for (const p of this.pedestrians) p.update(dtMs, this.world, this.rng);
    this.applyTrafficBlocking(dtMs);
    for (const c of this.civilianCars) {
      if (this.inCar && this.activeCar === c) continue;
      c.updateAi(dtMs, this.roadGraph, this.rng);
    }

    // Law officer respawns
    this.tickLawOfficerRespawns(dtMs);

    // Wanted decay depends on distance to law units
    const targetPos = this.getPlayerTargetWorld();
    const nearLaw = this.isNearLaw(targetPos);
    this.wanted.update(timeMs, nearLaw);

    const stars = this.wanted.stars;
    this.applyLawActivation(stars);
    this.updateLawBehavior(dtMs, timeMs, stars);
    this.maybeSpawnRoadblock(timeMs, stars);

    this.updateHud();
  }

  private tickLawOfficerRespawns(dtMs: number): void {
    for (const unit of this.lawUnits) {
      if (!unit.enabled) continue;
      for (const officer of unit.officers) {
        if (officer.tickRespawn(dtMs)) {
          officer.resetStowed(unit.car.sprite.x, unit.car.sprite.y);
        }
      }
    }
  }

  private isNearLaw(targetPos: Vec2): boolean {
    const escapeD2 = this.wanted.settings.escapeDistancePx ** 2;

    for (const unit of this.lawUnits) {
      if (!unit.enabled) continue;

      const car = unit.car;
      if (!car.dead) {
        const dx = car.sprite.x - targetPos.x;
        const dy = car.sprite.y - targetPos.y;
        if (dx * dx + dy * dy <= escapeD2) return true;
      }

      for (const officer of unit.officers) {
        if (!officer.deployed || officer.dead) continue;
        const dx = officer.sprite.x - targetPos.x;
        const dy = officer.sprite.y - targetPos.y;
        if (dx * dx + dy * dy <= escapeD2) return true;
      }
    }

    if (this.heli.active) {
      const dx = this.heli.sprite.x - targetPos.x;
      const dy = this.heli.sprite.y - targetPos.y;
      if (dx * dx + dy * dy <= escapeD2) return true;
    }

    return false;
  }

  private applyLawActivation(stars: WantedStars): void {
    if (stars === this.lastStars) return;

    const prev = this.lastStars;
    this.lastStars = stars;

    if (prev > 0 && stars === 0) {
      this.barricades.clear();
      this.arrestHoldMs = 0;
    }

    const base = this.world.policeStation.entranceWorld;
    const wantHeli = stars >= 3;
    if (wantHeli !== this.heli.active) {
      this.heli.setActive(wantHeli);
      if (wantHeli) this.heli.reset(base.x, base.y);
    }

    for (const unit of this.lawUnits) {
      if (unit.kind === "police") continue;
      const shouldEnable = stars >= unit.minStars;
      if (shouldEnable && !unit.enabled) this.enableLawUnit(unit);
      else if (!shouldEnable && unit.enabled) this.disableLawUnit(unit);
    }
  }

  private enableLawUnit(unit: LawUnit): void {
    unit.enabled = true;
    unit.car.reset(unit.spawnWorld.x, unit.spawnWorld.y);
    unit.car.setHomeNodes(this.policeHomeNodes, this.rng);
    if (this.policeHomeNodes.length > 0) {
      unit.car.targetNode = this.policeHomeNodes[randInt(this.rng, 0, this.policeHomeNodes.length - 1)]!;
    }
    unit.car.pickNextNode(this.roadGraph, this.rng);

    for (const officer of unit.officers) {
      officer.resetStowed(unit.car.sprite.x, unit.car.sprite.y);
      officer.stow();
      officer.sprite.setPosition(unit.car.sprite.x, unit.car.sprite.y);
    }
  }

  private disableLawUnit(unit: LawUnit): void {
    unit.enabled = false;
    unit.car.stopNow();
    unit.car.sprite.setVelocity(0, 0);
    unit.car.sprite.setVisible(false);
    unit.car.sprite.setActive(false);
    const body = unit.car.sprite.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
      body.stop();
      body.enable = false;
    }
    unit.car.sprite.setPosition(-9999, -9999);

    for (const officer of unit.officers) {
      officer.stow();
      officer.sprite.setPosition(-9999, -9999);
    }
  }

  private updateLawBehavior(dtMs: number, nowMs: number, stars: WantedStars): void {
    const wanted = stars > 0;
    const lawHostile = stars >= 4 || this.wanted.aggressiveToLaw;
    const arrestMode = wanted && stars <= 3 && !lawHostile;
    const playerOnFoot = !this.inCar;

    if (!arrestMode || !playerOnFoot) this.arrestHoldMs = 0;

    const targetPos = this.getPlayerTargetWorld();

    // Helicopter (3+ stars follows; 4+ stars shoots)
    const heli = this.heli.updateFollow(dtMs, nowMs, targetPos, lawHostile && stars >= 4);
    if (heli.shoot) {
      this.fireLawProjectile(this.heli.sprite.x, this.heli.sprite.y, heli.angleRad, 1120, 1, 950, 26, 1, 0.03);
    }

    const policeChaseCount = wanted ? Math.min(3, Number(stars)) : 0;
    let policeIndex = 0;

    for (const unit of this.lawUnits) {
      if (!unit.enabled) continue;

      const isPolice = unit.kind === "police";
      const chasing = wanted && (isPolice ? policeIndex < policeChaseCount : stars >= unit.minStars);
      if (isPolice) policeIndex++;

      if (!chasing) {
        for (const officer of unit.officers) officer.stow();
        unit.car.updatePolice(dtMs, nowMs, false, this.roadGraph, this.rng, targetPos);
        continue;
      }

      if (!playerOnFoot) {
        for (const officer of unit.officers) officer.stow();
        const result = unit.car.updatePolice(dtMs, nowMs, true, this.roadGraph, this.rng, targetPos);
        if (lawHostile && result.shoot) this.fireFromUnit(unit, unit.car.sprite.x, unit.car.sprite.y, result.angleRad);
        if (lawHostile) this.tryRamUnit(unit, targetPos, nowMs);
        continue;
      }

      // Player on foot
      const playerPos = { x: this.player.sprite.x, y: this.player.sprite.y };

      if (unit.officers.length === 0) {
        const result = unit.car.updatePolice(dtMs, nowMs, true, this.roadGraph, this.rng, playerPos);
        if (lawHostile && result.shoot) this.fireFromUnit(unit, unit.car.sprite.x, unit.car.sprite.y, result.angleRad);
        if (lawHostile) this.tryRamUnit(unit, playerPos, nowMs);
        continue;
      }

      let anyDeployed = false;
      let nearestD2 = Number.POSITIVE_INFINITY;

      for (const officer of unit.officers) {
        if (!officer.deployed || officer.dead) continue;
        anyDeployed = true;
        const result = officer.updateOnFoot(dtMs, nowMs, playerPos);
        if (lawHostile && result.shoot) this.fireFromUnit(unit, officer.sprite.x, officer.sprite.y, result.angleRad);
        const dx = officer.sprite.x - playerPos.x;
        const dy = officer.sprite.y - playerPos.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < nearestD2) nearestD2 = d2;
      }

      if (anyDeployed) {
        unit.car.stopNow();
        if (arrestMode) {
          const close = nearestD2 < 18 * 18;
          if (close) this.arrestHoldMs += dtMs;
          else this.arrestHoldMs = Math.max(0, this.arrestHoldMs - dtMs * 1.5);

          if (this.arrestHoldMs >= 900) {
            this.onBusted(nowMs);
            return;
          }
        }
        continue;
      }

      // No officers deployed yet: deploy when close enough.
      const deployDist2 = 260 * 260;
      const dx = unit.car.sprite.x - playerPos.x;
      const dy = unit.car.sprite.y - playerPos.y;
      const d2 = dx * dx + dy * dy;

      if (d2 <= deployDist2) {
        unit.car.stopNow();
        this.deployOfficers(unit, nowMs);
        continue;
      }

      // Not close enough yet: drive closer, but don't shoot from the car.
      for (const officer of unit.officers) officer.stow();
      unit.car.updatePolice(dtMs, nowMs, true, this.roadGraph, this.rng, playerPos);
    }
  }

  private deployOfficers(unit: LawUnit, nowMs: number): void {
    const car = unit.car.sprite;
    const off = 46;
    const slots: Vec2[] = [
      { x: car.x + off, y: car.y },
      { x: car.x - off, y: car.y },
      { x: car.x, y: car.y + off },
      { x: car.x, y: car.y - off },
      { x: car.x + off, y: car.y + off },
      { x: car.x - off, y: car.y + off },
      { x: car.x + off, y: car.y - off },
      { x: car.x - off, y: car.y - off }
    ];

    let slotIndex = 0;
    for (const officer of unit.officers) {
      if (officer.dead || officer.deployed) continue;

      let deploy = { x: car.x, y: car.y };
      for (let tries = 0; tries < slots.length; tries++) {
        const c = slots[(slotIndex + tries) % slots.length]!;
        const tt = worldToTile(c.x, c.y);
        if (!isSolid(getTile(this.world, tt.x, tt.y))) {
          deploy = c;
          slotIndex = (slotIndex + tries + 1) % slots.length;
          break;
        }
      }

      officer.deployAt(deploy.x, deploy.y, nowMs);
    }
  }

  private fireFromUnit(unit: LawUnit, x: number, y: number, angleRad: number): void {
    const muzzle = unit.kind === "tank" ? 52 : 28;
    this.fireLawProjectile(x, y, angleRad, unit.bulletSpeed, unit.bulletDamage, unit.kind === "tank" ? 1200 : 900, muzzle, unit.burst, unit.spreadRad);
  }

  private fireLawProjectile(
    x: number,
    y: number,
    angleRad: number,
    speed: number,
    damage: number,
    lifeMs: number,
    muzzle: number,
    burst: number,
    spreadRad: number
  ): void {
    for (let i = 0; i < burst; i++) {
      const t = burst <= 1 ? 0 : (i / (burst - 1)) * 2 - 1; // -1..1
      const jitter = (this.rng() - 0.5) * spreadRad * 0.6;
      const a = angleRad + t * spreadRad * 0.5 + jitter;
      this.bullets.fire({
        x: x + Math.cos(a) * muzzle,
        y: y + Math.sin(a) * muzzle,
        angleRad: a,
        faction: "police",
        speed,
        damage,
        lifeMs
      });
    }
  }

  private tryRamUnit(unit: LawUnit, target: Vec2, nowMs: number): void {
    if (nowMs < this.ramCooldownMs) return;
    const car = unit.car;
    if (car.dead) return;

    const dx = target.x - car.sprite.x;
    const dy = target.y - car.sprite.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 60) return;
    if (Math.abs(car.speed) < 170) return;

    const damage = unit.kind === "tank" ? 3 : 1;
    this.player.takeDamage(damage);
    this.ramCooldownMs = nowMs + (unit.kind === "tank" ? 650 : 450);
  }

  private maybeSpawnRoadblock(nowMs: number, stars: WantedStars): void {
    if (stars < 2) return;
    const interval = stars >= 5 ? 5200 : stars >= 4 ? 6800 : 9000;
    if (nowMs < this.lastRoadblockMs + interval) return;

    const origin = this.getPlayerTargetWorld();
    const dir = this.getPlayerMoveDir();

    const node = this.pickRoadblockNode(origin, dir, 520, 1400);
    if (!node) return;
    if (!this.canPlaceRoadblock(node.x, node.y, dir.x, dir.y)) return;

    const ttl = stars >= 5 ? 18_000 : 14_000;
    this.barricades.spawnRoadblock(node.x, node.y, dir.x, dir.y, ttl);
    this.lastRoadblockMs = nowMs;
  }

  private getPlayerMoveDir(): Vec2 {
    if (this.inCar) {
      const body = this.activeCar.sprite.body;
      if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) {
        const v = Math.hypot(body.velocity.x, body.velocity.y);
        if (v > 40) return { x: body.velocity.x / v, y: body.velocity.y / v };
      }
      return { x: Math.cos(this.activeCar.headingRad), y: Math.sin(this.activeCar.headingRad) };
    }
    return { x: Math.cos(this.player.aimRad), y: Math.sin(this.player.aimRad) };
  }

  private pickRoadblockNode(origin: Vec2, dir: Vec2, minDist: number, maxDist: number): Vec2 | null {
    const minD2 = minDist * minDist;
    const maxD2 = maxDist * maxDist;
    let best: Vec2 | null = null;
    let bestScore = -Infinity;

    for (const n of this.roadGraph.nodes) {
      const p = n.world;
      const dx = p.x - origin.x;
      const dy = p.y - origin.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD2 || d2 > maxD2) continue;

      const dist = Math.sqrt(d2);
      const dot = (dx * dir.x + dy * dir.y) / dist;
      if (dot < 0.25) continue;

      const score = dot * 1000 - Math.abs(dist - 920);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  private canPlaceRoadblock(x: number, y: number, dirX: number, dirY: number): boolean {
    const horizontalTravel = Math.abs(dirX) >= Math.abs(dirY);
    const offsets = [-48, -16, 16, 48];

    for (const o of offsets) {
      const px = horizontalTravel ? x : x + o;
      const py = horizontalTravel ? y + o : y;
      const t = worldToTile(px, py);
      if (isSolid(getTile(this.world, t.x, t.y))) return false;
    }
    return true;
  }

  private readControls(): Controls {
    const left = this.cursors.left?.isDown || this.keys.A.isDown;
    const right = this.cursors.right?.isDown || this.keys.D.isDown;
    const up = this.cursors.up?.isDown || this.keys.W.isDown;
    const down = this.cursors.down?.isDown || this.keys.S.isDown;
    const brake = this.keys.SPACE.isDown;

    return { up: !!up, down: !!down, left: !!left, right: !!right, brake: !!brake };
  }

  private findNearestEnterableCar(maxDist: number): Car | TrafficCar | null {
    const px = this.player.sprite.x;
    const py = this.player.sprite.y;
    const maxD2 = maxDist * maxDist;
    let best: Car | TrafficCar | null = null;
    let bestD2 = maxD2;

    const consider = (car: Car): void => {
      if (car.dead) return;
      const dx = car.sprite.x - px;
      const dy = car.sprite.y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = car;
      }
    };

    consider(this.playerCar);
    for (const c of this.civilianCars) consider(c);
    return best;
  }

  private tryEnterCar(): void {
    if (this.inCar) return;
    const car = this.findNearestEnterableCar(70);
    if (!car) return;
    if (car instanceof TrafficCar && Math.abs(car.speed) > 60) return;

    this.activeCar = car;
    this.inCar = true;
    this.activeCar.stopNow();
    this.activeCar.setPushable(true);
    this.player.setVisible(false);
    this.cameras.main.startFollow(this.activeCar.sprite, true, 0.12, 0.12);
  }

  private exitCar(): void {
    const car = this.activeCar.sprite;

    const offsets: Vec2[] = [
      { x: 0, y: -54 },
      { x: 54, y: 0 },
      { x: 0, y: 54 },
      { x: -54, y: 0 }
    ];

    let spawn = { x: car.x + offsets[0].x, y: car.y + offsets[0].y };
    for (const o of offsets) {
      const cx = car.x + o.x;
      const cy = car.y + o.y;
      const t = worldToTile(cx, cy);
      const kind = getTile(this.world, t.x, t.y);
      if (!isSolid(kind)) {
        spawn = { x: cx, y: cy };
        break;
      }
    }

    this.player.sprite.setPosition(spawn.x, spawn.y);
    this.inCar = false;
    this.activeCar.stopNow();
    this.activeCar.setPushable(false);
    if (this.activeCar instanceof TrafficCar) this.activeCar.requestYield(1200);
    this.player.setVisible(true);
    this.cameras.main.startFollow(this.player.sprite, true, 0.12, 0.12);
  }

  private getPlayerTargetWorld(): Vec2 {
    if (this.inCar) return { x: this.activeCar.sprite.x, y: this.activeCar.sprite.y };
    return { x: this.player.sprite.x, y: this.player.sprite.y };
  }

  private tryFirePlayer(pointer?: Phaser.Input.Pointer): void {
    if (!this.hasPistol) return;
    const timeMs = this.time.now;
    if (timeMs < this.nextPlayerShotMs) return;
    this.nextPlayerShotMs = timeMs + 140;

    const origin = this.getPlayerTargetWorld();
    let angle = this.inCar ? this.activeCar.headingRad : this.player.aimRad;

    if (pointer) {
      const p = pointer.positionToCamera(this.cameras.main) as Phaser.Math.Vector2;
      angle = Phaser.Math.Angle.Between(origin.x, origin.y, p.x, p.y);
    }

    const muzzle = 22;
    this.bullets.fire({
      x: origin.x + Math.cos(angle) * muzzle,
      y: origin.y + Math.sin(angle) * muzzle,
      angleRad: angle,
      faction: "player",
      speed: 860,
      damage: 1,
      lifeMs: 850
    });
  }

  private firePolice(x: number, y: number, angleRad: number): void {
    const muzzle = 28;
    this.bullets.fire({
      x: x + Math.cos(angleRad) * muzzle,
      y: y + Math.sin(angleRad) * muzzle,
      angleRad,
      faction: "police",
      speed: 940,
      damage: 1,
      lifeMs: 900
    });
  }

  private tryRam(pc: PoliceCar, target: Vec2, nowMs: number): void {
    if (nowMs < this.ramCooldownMs) return;
    if (pc.dead) return;
    const dx = target.x - pc.sprite.x;
    const dy = target.y - pc.sprite.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 60) return;
    if (Math.abs(pc.speed) < 170) return;

    this.player.takeDamage(1);
    this.ramCooldownMs = nowMs + 450;
  }

  private onPlayerBlocksTrafficCar(carObj: Phaser.GameObjects.GameObject): void {
    const target = carObj as EntitySprite;
    const ent = target.__entity;
    if (!(ent instanceof TrafficCar)) return;
    if (!this.civilianCars.includes(ent)) return;
    ent.requestYield(900);
    ent.stopNow();
  }

  private onCarHitsPed(carObj: Phaser.GameObjects.GameObject, npcObj: Phaser.GameObjects.GameObject): void {
    if (!this.inCar) return;
    if (carObj !== this.activeCar.sprite) return;
    if (this.activeCar.dead) return;

    const carBody = this.activeCar.sprite.body;
    if (!carBody || carBody instanceof Phaser.Physics.Arcade.StaticBody) return;

    const speed = Math.hypot(carBody.velocity.x, carBody.velocity.y);
    if (speed < 120) return;

    const target = npcObj as EntitySprite;
    const ent = target.__entity;
    const damage = speed > 240 ? 999 : 3;
    const nowMs = this.time.now;

    if (ent instanceof Pedestrian) {
      const wasDead = ent.dead;
      ent.takeDamage(damage);
      if (!wasDead && ent.dead) this.wanted.onPedKilled(nowMs);
      return;
    }

    if (ent instanceof PoliceOfficer) {
      const wasDead = ent.dead;
      ent.takeDamage(damage);
      this.wanted.onLawAttacked(nowMs);
      if (!wasDead && ent.dead) this.wanted.onCopKilled(nowMs);
      return;
    }
  }

  private onCarsCollide(aObj: Phaser.GameObjects.GameObject, bObj: Phaser.GameObjects.GameObject): void {
    const aGo = aObj as EntitySprite;
    const bGo = bObj as EntitySprite;
    const entA = aGo.__entity;
    const entB = bGo.__entity;
    if (!(entA instanceof Car) || !(entB instanceof Car)) return;

    const aIsActive = aObj === this.activeCar.sprite;
    const bIsActive = bObj === this.activeCar.sprite;
    if (!aIsActive && !bIsActive) return;

    // If the player is not driving, treat their parked car as a blocker so traffic stops for hijacking.
    if (!this.inCar) {
      const other = aIsActive ? entB : entA;
      if (other instanceof TrafficCar && this.civilianCars.includes(other)) {
        other.requestYield(1200);
        other.stopNow();
      }
      return;
    }

    const active = aIsActive ? entA : entB;
    const other = aIsActive ? entB : entA;

    const activeBody = active.sprite.body;
    const otherBody = other.sprite.body;
    if (!activeBody || activeBody instanceof Phaser.Physics.Arcade.StaticBody) return;
    if (!otherBody || otherBody instanceof Phaser.Physics.Arcade.StaticBody) return;

    const rvx = activeBody.velocity.x - otherBody.velocity.x;
    const rvy = activeBody.velocity.y - otherBody.velocity.y;
    const relSpeed = Math.hypot(rvx, rvy);
    if (relSpeed < 140) return;

    const damp = relSpeed > 300 ? 0.2 : 0.35;
    activeBody.setVelocity(activeBody.velocity.x * damp, activeBody.velocity.y * damp);
    active.speed *= damp;

    // Collision impacts should not "explode" cars in this prototype. Just stun/slow them.
    other.stopNow();
    otherBody.setVelocity(otherBody.velocity.x * 0.15, otherBody.velocity.y * 0.15);
    other.speed *= 0.15;
    if (other instanceof TrafficCar && this.civilianCars.includes(other)) other.requestYield(900);
  }

  private applyTrafficBlocking(dtMs: number): void {
    // Civilian traffic should stop if the player blocks the road with a car or on foot,
    // so you can walk up and hijack without them ramming/pushing forever.
    const playerOnFoot = !this.inCar;
    const playerPos = { x: this.player.sprite.x, y: this.player.sprite.y };

    const blockerCar = this.activeCar;
    const blockerCarStopped = Math.abs(blockerCar.speed) < 35;
    const blockerPos = { x: blockerCar.sprite.x, y: blockerCar.sprite.y };

    for (const c of this.civilianCars) {
      if (c.dead) continue;
      if (this.inCar && this.activeCar === c) continue;

      const hx = Math.cos(c.headingRad);
      const hy = Math.sin(c.headingRad);

      // Blocked by player on foot (standing in the road).
      if (playerOnFoot) {
        const dx = playerPos.x - c.sprite.x;
        const dy = playerPos.y - c.sprite.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 200 * 200) {
          const dist = Math.sqrt(d2) || 1;
          const dot = (dx * hx + dy * hy) / dist;
          if (dot > 0.58) c.requestYield(d2 < 90 * 90 ? 850 : 320);
        }
      }

      // Blocked by a stopped player vehicle (parked across the road).
      if (blockerCarStopped && blockerCar !== c) {
        const dx = blockerPos.x - c.sprite.x;
        const dy = blockerPos.y - c.sprite.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 240 * 240) {
          const dist = Math.sqrt(d2) || 1;
          const dot = (dx * hx + dy * hy) / dist;
          if (dot > 0.62) c.requestYield(d2 < 120 * 120 ? 1000 : 420);
        }
      }

      // If they're already yielding, keep them hard-stopped (no sliding).
      if (c.isYielding()) c.stopNow();
    }
  }

  private onBulletHits(bulletObj: Phaser.GameObjects.GameObject, targetObj: Phaser.GameObjects.GameObject): void {
    const b = bulletObj as BulletSprite;
    const meta = b.__bullet;
    if (!meta || !meta.active) return;

    const target = targetObj as EntitySprite;
    const ent = target.__entity;
    const nowMs = this.time.now;

    // Bullet vs world entities
    if (ent instanceof Pedestrian) {
      const wasDead = ent.dead;
      ent.takeDamage(meta.damage);
      if (meta.faction === "player" && !wasDead && ent.dead) this.wanted.onPedKilled(nowMs);
      this.bullets.deactivateByGameObject(bulletObj);
      return;
    }

    if (ent instanceof PoliceCar) {
      // No friendly fire between law units for this prototype.
      if (meta.faction !== "player") {
        this.bullets.deactivateByGameObject(bulletObj);
        return;
      }

      const wasDead = ent.dead;
      ent.takeDamage(meta.damage);
      this.wanted.onLawAttacked(nowMs);
      if (!wasDead && ent.dead) this.wanted.onCopKilled(nowMs);
      this.bullets.deactivateByGameObject(bulletObj);
      return;
    }

    if (ent instanceof PoliceOfficer) {
      if (meta.faction !== "player") {
        this.bullets.deactivateByGameObject(bulletObj);
        return;
      }

      const wasDead = ent.dead;
      ent.takeDamage(meta.damage);
      this.wanted.onLawAttacked(nowMs);
      if (!wasDead && ent.dead) this.wanted.onCopKilled(nowMs);
      this.bullets.deactivateByGameObject(bulletObj);
      return;
    }

    if (ent instanceof TrafficCar) {
      const isActiveVehicle = this.inCar && targetObj === this.activeCar.sprite;
      if (isActiveVehicle) {
        if (meta.faction === "player") {
          ent.stopNow();
          this.bullets.deactivateByGameObject(bulletObj);
          return;
        }
        if (meta.faction === "police") {
          this.player.takeDamage(meta.damage);
          this.bullets.deactivateByGameObject(bulletObj);
          return;
        }
      }

      ent.takeDamage(meta.damage);
      this.bullets.deactivateByGameObject(bulletObj);
      return;
    }

    if (ent instanceof Player) {
      if (meta.faction === "police") {
        ent.takeDamage(meta.damage);
        this.bullets.deactivateByGameObject(bulletObj);
      }
      return;
    }

    if (ent instanceof Car) {
      const isActiveVehicle = this.inCar && targetObj === this.activeCar.sprite;

      if (meta.faction === "player") {
        // Don't let the player accidentally shove parked cars around with bullets.
        ent.stopNow();
        this.bullets.deactivateByGameObject(bulletObj);
        return;
      }
      if (meta.faction === "police") {
        if (isActiveVehicle) this.player.takeDamage(meta.damage);
        this.bullets.deactivateByGameObject(bulletObj);
        return;
      }
      return;
    }
  }

  private onWasted(timeMs: number): void {
    this.wastedUntilMs = timeMs + 2000;
    this.wastedText.setVisible(true);

    // Stop movement
    this.player.sprite.setVelocity(0, 0);
    this.activeCar.sprite.setVelocity(0, 0);
    this.activeCar.stopNow();

    // Reset game state after a short delay
    this.time.delayedCall(2000, () => {
      this.wastedText.setVisible(false);
      this.respawn();
    });
  }

  private onBusted(timeMs: number): void {
    if (timeMs < this.bustedUntilMs) return;
    this.bustedUntilMs = timeMs + 2000;
    this.bustedText.setVisible(true);

    // Stop movement
    this.player.sprite.setVelocity(0, 0);
    this.activeCar.sprite.setVelocity(0, 0);
    this.activeCar.stopNow();

    this.time.delayedCall(2000, () => {
      this.bustedText.setVisible(false);
      this.respawn();
    });
  }

  private respawn(): void {
    this.inCar = false;
    this.player.reset(this.world.spawns.player.x, this.world.spawns.player.y);
    this.activeCar.stopNow();
    this.activeCar.setPushable(false);
    this.playerCar.reset(this.world.spawns.car.x, this.world.spawns.car.y);
    this.playerCar.setPushable(false);
    this.activeCar = this.playerCar;
    this.cameras.main.startFollow(this.player.sprite, true, 0.12, 0.12);

    this.wanted.reset();
    this.bullets.clear();
    this.barricades.clear();
    this.lastStars = 0;
    this.lastRoadblockMs = this.time.now;
    this.arrestHoldMs = 0;

    // Drop weapon again
    this.hasPistol = false;
    this.weaponPickup.setPosition(this.world.spawns.weapon.x, this.world.spawns.weapon.y);
    this.weaponPickup.setVisible(true);
    const body = this.weaponPickup.body;
    if (body && !(body instanceof Phaser.Physics.Arcade.StaticBody)) body.enable = true;

    // Restore law units near station
    for (const unit of this.lawUnits) {
      if (unit.kind === "police") {
        unit.enabled = true;
        unit.car.reset(unit.spawnWorld.x, unit.spawnWorld.y);
        unit.car.setHomeNodes(this.policeHomeNodes, this.rng);
        if (this.policeHomeNodes.length > 0) {
          unit.car.targetNode = this.policeHomeNodes[randInt(this.rng, 0, this.policeHomeNodes.length - 1)]!;
        }
        unit.car.pickNextNode(this.roadGraph, this.rng);

        for (const officer of unit.officers) {
          officer.resetStowed(unit.car.sprite.x, unit.car.sprite.y);
        }
      } else {
        this.disableLawUnit(unit);
      }
    }

    const base = this.world.policeStation.entranceWorld;
    this.heli.setActive(false);
    this.heli.reset(base.x, base.y);
  }

  private spawnPedestrians(count: number): void {
    this.pedestrians = [];
    for (let i = 0; i < count; i++) {
      const pos = randomSidewalkWorld(this.world, this.rng);
      const ped = new Pedestrian(this, pos.x, pos.y, "ped");
      (ped.sprite as EntitySprite).__entity = ped;
      ped.sprite.setTint(Phaser.Display.Color.RandomRGB(this.rng()).color);
      this.pedestrians.push(ped);
      this.pedGroup.add(ped.sprite);
    }
  }

  private spawnCivilianCars(count: number): void {
    this.civilianCars = [];
    for (let i = 0; i < count; i++) {
      const startNode = randInt(this.rng, 0, this.roadGraph.nodes.length - 1);
      const spawn = this.roadGraph.nodes[startNode]?.world ?? randomRoadWorld(this.world, this.rng);
      const car = new TrafficCar(this, spawn.x, spawn.y, "car");
      (car.sprite as EntitySprite).__entity = car;
      car.sprite.setTint(Phaser.Display.Color.RandomRGB(this.rng()).color);
      car.targetNode = startNode;
      car.pickNextNode(this.roadGraph, this.rng);
      this.civilianCars.push(car);
      this.civCarGroup.add(car.sprite);
    }
  }

  private spawnLawUnits(): void {
    const station = this.world.policeStation.labelWorld;
    const radius = 1800;
    const r2 = radius * radius;

    this.policeHomeNodes = [];
    for (let i = 0; i < this.roadGraph.nodes.length; i++) {
      const p = this.roadGraph.nodes[i].world;
      const dx = p.x - station.x;
      const dy = p.y - station.y;
      if (dx * dx + dy * dy <= r2) this.policeHomeNodes.push(i);
    }
    if (this.policeHomeNodes.length < 8) {
      this.policeHomeNodes = this.roadGraph.nodes.map((_, i) => i);
    }

    const base = this.world.policeStation.entranceWorld;
    this.lawUnits = [];

    const addUnit = (unit: LawUnit): void => {
      this.lawUnits.push(unit);
    };

    const addOfficer = (officer: PoliceOfficer): void => {
      (officer.sprite as EntitySprite).__entity = officer;
      this.lawOfficerGroup.add(officer.sprite);
    };

    const addCar = (car: PoliceCar): void => {
      (car.sprite as EntitySprite).__entity = car;
      this.lawCarGroup.add(car.sprite);
      car.setHomeNodes(this.policeHomeNodes, this.rng);
      if (this.policeHomeNodes.length > 0) {
        car.targetNode = this.policeHomeNodes[randInt(this.rng, 0, this.policeHomeNodes.length - 1)]!;
      }
      car.pickNextNode(this.roadGraph, this.rng);
    };

    // 1–3 stars: police cars (1..3 chasers)
    const policeCount = 3;
    for (let i = 0; i < policeCount; i++) {
      const spawn = { x: base.x + (i % 2) * 48, y: base.y + Math.floor(i / 2) * 48 };
      const pc = new PoliceCar(this, spawn.x, spawn.y, "policeCar");
      pc.shootCooldownMs = 420;
      pc.shootRangePx = 540;
      addCar(pc);

      const cop = new PoliceOfficer(this, pc.sprite.x, pc.sprite.y, "cop");
      cop.maxHp = 6;
      cop.hp = 6;
      cop.shootCooldownMs = 520;
      cop.shootRangePx = 520;
      cop.moveSpeed = 140;
      cop.stopDistPx = 90;
      cop.resetStowed(pc.sprite.x, pc.sprite.y);
      addOfficer(cop);

      addUnit({
        kind: "police",
        minStars: 0,
        car: pc,
        officers: [cop],
        enabled: true,
        spawnWorld: spawn,
        bulletSpeed: 940,
        bulletDamage: 1,
        burst: 1,
        spreadRad: 0.03
      });
    }

    // 4 stars: SWAT (2 cars, 4 officers each, machine gun)
    for (let i = 0; i < 2; i++) {
      const spawn = { x: base.x + 190 + i * 60, y: base.y + 20 };
      const pc = new PoliceCar(this, spawn.x, spawn.y, "swatCar");
      pc.maxHp = 18;
      pc.hp = 18;
      pc.shootCooldownMs = 170;
      pc.shootRangePx = 680;
      addCar(pc);

      const officers: PoliceOfficer[] = [];
      for (let k = 0; k < 4; k++) {
        const sw = new PoliceOfficer(this, pc.sprite.x, pc.sprite.y, "swat");
        sw.maxHp = 8;
        sw.hp = 8;
        sw.shootCooldownMs = 170;
        sw.shootRangePx = 620;
        sw.moveSpeed = 165;
        sw.stopDistPx = 120;
        sw.sprite.setTint(0x1d2b36);
        sw.resetStowed(pc.sprite.x, pc.sprite.y);
        addOfficer(sw);
        officers.push(sw);
      }

      const unit: LawUnit = {
        kind: "swat",
        minStars: 4,
        car: pc,
        officers,
        enabled: true,
        spawnWorld: spawn,
        bulletSpeed: 1020,
        bulletDamage: 1,
        burst: 2,
        spreadRad: 0.08
      };
      addUnit(unit);
      this.disableLawUnit(unit);
    }

    // 5 stars: FBI (2 cars)
    for (let i = 0; i < 2; i++) {
      const spawn = { x: base.x + 190 + i * 60, y: base.y + 90 };
      const pc = new PoliceCar(this, spawn.x, spawn.y, "fbiCar");
      pc.maxHp = 18;
      pc.hp = 18;
      pc.shootCooldownMs = 220;
      pc.shootRangePx = 720;
      addCar(pc);

      const officers: PoliceOfficer[] = [];
      for (let k = 0; k < 2; k++) {
        const ag = new PoliceOfficer(this, pc.sprite.x, pc.sprite.y, "fbi");
        ag.maxHp = 7;
        ag.hp = 7;
        ag.shootCooldownMs = 240;
        ag.shootRangePx = 650;
        ag.moveSpeed = 170;
        ag.stopDistPx = 130;
        ag.sprite.setTint(0x202020);
        ag.resetStowed(pc.sprite.x, pc.sprite.y);
        addOfficer(ag);
        officers.push(ag);
      }

      const unit: LawUnit = {
        kind: "fbi",
        minStars: 5,
        car: pc,
        officers,
        enabled: true,
        spawnWorld: spawn,
        bulletSpeed: 1080,
        bulletDamage: 1,
        burst: 2,
        spreadRad: 0.06
      };
      addUnit(unit);
      this.disableLawUnit(unit);
    }

    // 6 stars: Army jeep (1 car) + Tank (1)
    {
      const spawn = { x: base.x + 300, y: base.y + 20 };
      const pc = new PoliceCar(this, spawn.x, spawn.y, "armyCar");
      pc.maxHp = 24;
      pc.hp = 24;
      pc.shootCooldownMs = 180;
      pc.shootRangePx = 760;
      addCar(pc);

      const officers: PoliceOfficer[] = [];
      for (let k = 0; k < 2; k++) {
        const s = new PoliceOfficer(this, pc.sprite.x, pc.sprite.y, "soldier");
        s.maxHp = 10;
        s.hp = 10;
        s.shootCooldownMs = 200;
        s.shootRangePx = 700;
        s.moveSpeed = 155;
        s.stopDistPx = 150;
        s.sprite.setTint(0x2d3a24);
        s.resetStowed(pc.sprite.x, pc.sprite.y);
        addOfficer(s);
        officers.push(s);
      }

      const unit: LawUnit = {
        kind: "army",
        minStars: 6,
        car: pc,
        officers,
        enabled: true,
        spawnWorld: spawn,
        bulletSpeed: 1120,
        bulletDamage: 1,
        burst: 2,
        spreadRad: 0.09
      };
      addUnit(unit);
      this.disableLawUnit(unit);
    }

    {
      const spawn = { x: base.x + 300, y: base.y + 90 };
      const tank = new Tank(this, spawn.x, spawn.y, "tank");
      addCar(tank);

      const unit: LawUnit = {
        kind: "tank",
        minStars: 6,
        car: tank,
        officers: [],
        enabled: true,
        spawnWorld: spawn,
        bulletSpeed: 760,
        bulletDamage: 3,
        burst: 1,
        spreadRad: 0.04
      };
      addUnit(unit);
      this.disableLawUnit(unit);
    }
  }

  private updateHud(): void {
    const mode = this.inCar ? "DRIVING" : "ON FOOT";
    const speed = Math.round(Math.abs(this.activeCar.speed));

    const enterCar = this.inCar ? null : this.findNearestEnterableCar(70);
    const nearCar = !!enterCar;
    const enterLabel = enterCar ? (enterCar === this.playerCar ? "YOUR CAR" : "HIJACK") : "NO";

    const weapon = this.hasPistol ? "PISTOL" : "NONE";
    const stars = this.wanted.stars;
    const starStr = stars > 0 ? "★★★★★★".slice(0, stars) + "☆☆☆☆☆☆".slice(0, 6 - stars) : "OFF";
    const lawAggro = this.wanted.aggressiveToLaw ? "YES" : "NO";

    let police = 0;
    let swat = 0;
    let fbi = 0;
    let army = 0;
    let tank = 0;
    for (const u of this.lawUnits) {
      if (!u.enabled) continue;
      if (u.kind === "police") police++;
      else if (u.kind === "swat") swat++;
      else if (u.kind === "fbi") fbi++;
      else if (u.kind === "army") army++;
      else if (u.kind === "tank") tank++;
    }

    const lines: string[] = [];
    lines.push(`Mode: ${mode}   HP: ${this.player.hp}/${this.player.maxHp}`);
    lines.push(`Weapon: ${weapon}   Wanted: ${starStr}   Aggro: ${lawAggro}`);
    lines.push(`Carspeed: ${speed}   Colliders: ${this.collisionRects}`);
    lines.push(`Peds: ${this.pedestrians.length}  CivCars: ${this.civilianCars.length}  Law: P${police} S${swat} F${fbi} A${army} T${tank}  Barricades: ${this.barricades.activeCount()}`);
    lines.push(`Move: WASD/Arrows  Car: E enter/exit  Brake: Space  Shoot: F / Mouse`);
    if (!this.inCar) lines.push(`Near car: ${nearCar ? `YES (${enterLabel}, press E)` : "NO"}`);

    this.helpText.setText(lines.join("\n"));
  }

  private createTextures(): void {
    const ensure = (key: string, draw: () => void): void => {
      if (this.textures.exists(key)) return;
      draw();
    };

    ensure("player", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x2fd1ff, 1);
      g.fillRoundedRect(0, 0, 32, 32, 6);
      g.fillStyle(0x0b0b0f, 0.35);
      g.fillCircle(16, 11, 5);
      g.fillRoundedRect(11, 16, 10, 12, 4);
      g.generateTexture("player", 32, 32);
      g.destroy();
    });

    ensure("ped", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffffff, 1);
      g.fillRoundedRect(2, 6, 24, 20, 8);
      g.fillStyle(0x0b0b0f, 0.35);
      g.fillCircle(14, 10, 4);
      g.generateTexture("ped", 28, 28);
      g.destroy();
    });

    ensure("cop", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x3aa0ff, 1);
      g.fillRoundedRect(2, 6, 24, 20, 8);
      g.fillStyle(0x0b0b0f, 0.35);
      g.fillCircle(14, 10, 4);
      g.fillStyle(0xffffff, 0.85);
      g.fillRect(6, 20, 16, 4);
      g.generateTexture("cop", 28, 28);
      g.destroy();
    });

    ensure("car", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xffd24a, 1);
      g.fillRoundedRect(0, 0, 64, 48, 10);
      g.fillStyle(0x1a1f2a, 1);
      g.fillRoundedRect(10, 9, 44, 16, 6);
      g.fillStyle(0x0b0b0f, 0.25);
      g.fillRoundedRect(14, 28, 36, 10, 6);
      g.fillStyle(0xffffff, 0.75);
      g.fillRect(6, 6, 8, 4);
      g.fillRect(50, 6, 8, 4);
      g.generateTexture("car", 64, 48);
      g.destroy();
    });

    ensure("policeCar", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x3aa0ff, 1);
      g.fillRoundedRect(0, 0, 64, 48, 10);
      g.fillStyle(0x102040, 1);
      g.fillRoundedRect(10, 9, 44, 16, 6);
      g.fillStyle(0xffffff, 0.9);
      g.fillRect(18, 2, 28, 6); // lightbar base
      g.fillStyle(0xff3a3a, 0.9);
      g.fillRect(18, 2, 14, 6);
      g.fillStyle(0x3ad7ff, 0.9);
      g.fillRect(32, 2, 14, 6);
      g.generateTexture("policeCar", 64, 48);
      g.destroy();
    });

    ensure("swatCar", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x1b1f28, 1);
      g.fillRoundedRect(0, 0, 64, 48, 10);
      g.fillStyle(0x0b0e14, 1);
      g.fillRoundedRect(10, 9, 44, 16, 6);
      g.fillStyle(0xffffff, 0.7);
      g.fillRect(18, 2, 28, 6);
      g.fillStyle(0x5ed1ff, 0.75);
      g.fillRect(18, 2, 28, 6);
      g.fillStyle(0xffffff, 0.35);
      g.fillRoundedRect(6, 30, 52, 12, 6); // armor slab
      g.generateTexture("swatCar", 64, 48);
      g.destroy();
    });

    ensure("fbiCar", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x111114, 1);
      g.fillRoundedRect(0, 0, 64, 48, 10);
      g.fillStyle(0x2b2b30, 1);
      g.fillRoundedRect(10, 9, 44, 16, 6);
      g.fillStyle(0xffffff, 0.85);
      g.fillRect(10, 28, 44, 8); // badge stripe
      g.generateTexture("fbiCar", 64, 48);
      g.destroy();
    });

    ensure("armyCar", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x2d3a24, 1);
      g.fillRoundedRect(0, 0, 64, 48, 10);
      g.fillStyle(0x1f271a, 1);
      g.fillRoundedRect(10, 9, 44, 16, 6);
      g.fillStyle(0xa5b59a, 0.7);
      g.fillRect(6, 30, 52, 12);
      g.generateTexture("armyCar", 64, 48);
      g.destroy();
    });

    ensure("tank", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x35422b, 1);
      g.fillRoundedRect(0, 6, 72, 44, 10);
      g.fillStyle(0x1f271a, 1);
      g.fillRoundedRect(8, 14, 56, 24, 10);
      g.fillStyle(0x0b0b0f, 0.35);
      g.fillRect(6, 44, 60, 6); // tracks
      g.fillRect(6, 6, 60, 6);
      g.fillStyle(0x65765a, 1);
      g.fillRect(36, 24, 34, 4); // barrel
      g.fillCircle(32, 26, 10); // turret
      g.generateTexture("tank", 72, 52);
      g.destroy();
    });

    ensure("heli", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x3a3a3a, 1);
      g.fillRoundedRect(4, 10, 44, 18, 10);
      g.fillStyle(0x0b0b0f, 0.6);
      g.fillRoundedRect(26, 12, 20, 12, 6);
      g.fillStyle(0xa8c7ff, 0.8);
      g.fillRect(8, 8, 52, 3); // rotor
      g.fillRect(28, 24, 3, 14); // tail
      g.generateTexture("heli", 64, 40);
      g.destroy();
    });

    ensure("bullet", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xfff2a6, 1);
      g.fillCircle(4, 4, 3);
      g.generateTexture("bullet", 8, 8);
      g.destroy();
    });

    ensure("barricade", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x2a2a2a, 1);
      g.fillRoundedRect(0, 0, 38, 22, 4);
      g.fillStyle(0xffd24a, 1);
      for (let i = 0; i < 6; i++) {
        g.fillRect(4 + i * 6, 4, 3, 14);
      }
      g.generateTexture("barricade", 38, 22);
      g.destroy();
    });

    ensure("pistol", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0xdadada, 1);
      g.fillRoundedRect(0, 4, 18, 6, 2); // barrel
      g.fillStyle(0x3a3a3a, 1);
      g.fillRoundedRect(12, 8, 6, 10, 2); // grip
      g.generateTexture("pistol", 24, 20);
      g.destroy();
    });

    ensure("swat", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x1b1f28, 1);
      g.fillRoundedRect(2, 6, 24, 20, 8);
      g.fillStyle(0x0b0b0f, 0.35);
      g.fillCircle(14, 10, 4);
      g.fillStyle(0xffffff, 0.7);
      g.fillRect(6, 20, 16, 4);
      g.generateTexture("swat", 28, 28);
      g.destroy();
    });

    ensure("fbi", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x101015, 1);
      g.fillRoundedRect(2, 6, 24, 20, 8);
      g.fillStyle(0xffffff, 0.85);
      g.fillRect(7, 20, 14, 4);
      g.generateTexture("fbi", 28, 28);
      g.destroy();
    });

    ensure("soldier", () => {
      const g = this.make.graphics({ x: 0, y: 0 }, false);
      g.fillStyle(0x2d3a24, 1);
      g.fillRoundedRect(2, 6, 24, 20, 8);
      g.fillStyle(0x0b0b0f, 0.35);
      g.fillCircle(14, 10, 4);
      g.fillStyle(0xa5b59a, 0.9);
      g.fillRect(6, 20, 16, 4);
      g.generateTexture("soldier", 28, 28);
      g.destroy();
    });
  }
}
