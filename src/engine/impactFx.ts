import type { FrostBelt } from '../render/frostBelt';
import { ShardBurst } from '../render/shardBurst';
import { checkBeltCollision, type BeltHit } from '../sim/beltCollision';
import type { ShipState } from '../types/space';

const SHIP_COLLISION_RADIUS = 18;
const IMPACT_COOLDOWN_S = 0.22;
const BELT_COLLISION_MAX_BETA = 0.6;

export class ImpactFx {
  readonly shardBurst = new ShardBurst();
  private readonly hit: BeltHit = { index: -1, wx: 0, wy: 0, wz: 0, nx: 0, ny: 1, nz: 0, radius: 0 };
  private cooldown = 0;
  private lastHitIndex = -1;
  private shatterCount = 0;

  getShatterCount(): number {
    return this.shatterCount;
  }

  reset(): void {
    this.cooldown = 0;
    this.lastHitIndex = -1;
    this.hit.index = -1;
    this.shardBurst.mesh.visible = false;
  }

  step(
    dt: number,
    simTime: number,
    state: ShipState,
    beta: number,
    isCruise: boolean,
    warpIdle: boolean,
    belt: FrostBelt | null,
    onImpact: (strength: number) => void
  ): void {
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - Math.max(0, dt));

    if (beta <= BELT_COLLISION_MAX_BETA && !isCruise && warpIdle && belt && belt.mesh.visible && this.cooldown <= 0) {
      if (
        checkBeltCollision(
          belt.getCollisionSource(),
          simTime,
          state.posX,
          state.posY,
          state.posZ,
          SHIP_COLLISION_RADIUS,
          this.hit,
          this.lastHitIndex
        )
      ) {
        belt.shatterRock(this.hit.index);
        this.shardBurst.trigger(
          this.hit.wx, this.hit.wy, this.hit.wz,
          this.hit.nx, this.hit.ny, this.hit.nz,
          this.hit.radius,
          state.posX, state.posY, state.posZ
        );
        this.lastHitIndex = this.hit.index;
        this.cooldown = IMPACT_COOLDOWN_S;
        this.shatterCount++;
        onImpact(1.0);
      }
    }

    this.shardBurst.update(dt, state.posX, state.posY, state.posZ);
  }

  dispose(): void {
    this.shardBurst.dispose();
  }
}
