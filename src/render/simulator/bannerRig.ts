import * as THREE from 'three';
import type { BannerDoc, BannerStore, StandIndex } from '../../core/banner';
import { revealEase, isOpaqueSheet, aspectOf, revealSeconds } from '../../core/banner';
import { bannerToCanvas, onBannerImageReady } from '../bannerRender';
import type { StandFrame } from './standFrame';
import { resolveSlot, hangAnchorY, type ResolvedSlot } from './bannerSlot';
import {
  restSurface, waveSurface, newSurfaceRest, buildNormals, surfaceIndices, surfaceUVs, columnsU,
  SURF_COLS, SURF_ROWS, SURF_VERTS, type SurfaceRest,
} from './bannerSurface';

/**
 * Banners in the bowl.
 *
 * This used to be sixteen hundred lines: an XPBD cloth solver, a baked
 * heightfield collider, a rope net, a lashing pass and a lot of care about
 * the order constraints were applied in. It is now a mesh whose vertices come
 * from a pure function of (slot, time). The solver is gone, and with it every
 * bug that could only be described as a story about what happened on frame
 * four hundred.
 *
 * What is left here is only what a renderer has to do: own the Three.js
 * objects, keep the texture cache, run the reveal clock, and draw the rope
 * and the weight bar. The shape itself belongs to `bannerSurface`, which has
 * no Three.js in it and is checked exhaustively — every slot, on every ground,
 * for both kinds — by `npm run sweep:banner`.
 */

export interface BannerRigLayer {
  readonly object: THREE.Group;
  refresh(): void;
  /**
   * Advance the clock by `dt` real seconds and redraw the fabric.
   *
   * Returns true while a reveal is playing: that is the only motion here that
   * has to finish by itself. The wave does not need frames of its own; a view
   * that draws on demand can stop calling this when its camera is still, and
   * the sheet carries on from the same phase when it moves again
   * (performance plan P1.23).
   */
  update(elapsed: number, dt: number): boolean;
  play(id?: string): void;
  setProgress(id: string, p: number): void;
  /** Where a banner is in its reveal, for a scrub bar that follows it. */
  revealState(id: string): { progress: number; playing: boolean } | null;
  /**
   * Bring the banners to a given time without drawing.
   *
   * Kept for the shot harness, and now almost free: the shape is a function
   * of the clock, so there is no history to run forward and a still is
   * settled the moment it is asked for.
   */
  settle(seconds: number): void;
  pick(raycaster: THREE.Raycaster): string | null;
  select(id: string | null): void;
  census(): { banners: number; ropes: number; nets: number; bars: number; poles: number; particles: number };
  /**
   * Deepest any banner is inside its stand, in metres.
   *
   * Zero by construction — a stand banner's vertices ARE points of the stand
   * pushed out along its own normal — and measured anyway, because a gate
   * that trusts the construction it is gating is not a gate.
   */
  worstPenetration(): number;
  /** Retained for the harness. There is no solver left to sag. */
  worstSag(): number;
  /** World-space box the fabric occupies, for framing and for tests. */
  bounds(id: string): { min: [number, number, number]; max: [number, number, number] } | null;
  dispose(): void;
}

const ROPE_COLOR = 0xd8d2c4;
const BAR_COLOR = 0x2b2f36;
const POLE_COLOR = 0xa9afb7;
/** A pole stands this far above the corner it holds, and this far outside it. */
const POLE_OVER_M = 0.35;
const POLE_ASIDE_M = 0.18;
/** Fabric thickness above the concrete: what "inside the stand" means. */
const SOLID_CLEARANCE = 0.03;

interface Rig {
  doc: BannerDoc;
  /**
   * The stand and kind this rig was BUILT for.
   *
   * Scalars, copied at build time, and that is the whole point. The store
   * patches a banner in place — `patchSlot` assigns to `a.slot` on the same
   * document object — so the rig's `doc` and the document arriving in
   * `refresh` are the same object, and `existing.doc.slot.stand !== doc.slot.stand`
   * compared a number with itself and was never true. Changing the stand in
   * the panel therefore did nothing at all: the banner kept being drawn
   * against the frame of the stand it started on. Changing the TYPE was
   * silently broken the same way, so a banner switched to hanging kept its
   * old rigging.
   */
  standOf: StandIndex;
  standsOf: number;
  kindOf: BannerDoc['kind'];
  barOf: boolean;
  slot: ResolvedSlot;
  frame: StandFrame;
  group: THREE.Group;
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
  pos: Float32Array;
  nrm: Float32Array;
  /**
   * The shape without the wave, and what it was worked out from (performance
   * plan P1.20). Recomputed only when one of these changes; a still banner in
   * the wind costs the wave and nothing else.
   */
  rest: SurfaceRest;
  restSlot: ResolvedSlot | null;
  restFrame: StandFrame | null;
  restCrowd: number;
  restProgress: number;
  restWind: number;
  restKind: BannerDoc['kind'] | null;
  restBar: boolean;
  /** Where the ropes are tied, worked out with the rest; null for a corner held by a pole. */
  ties: [RigPoint | null, RigPoint | null] | null;
  texKey: string;
  ropes: THREE.Mesh[];
  /** One a top corner, shown where that corner has no roof to be tied to. */
  poles: THREE.Mesh[];
  bar: THREE.Mesh | null;
  outline: THREE.LineSegments;
  /** Reveal progress 0..1, how long it takes, and when it started. */
  prog: number;
  playing: boolean;
  t0: number;
  durationS: number;
}

/**
 * What the texture depends on.
 *
 * The SHAPE is in it. It was not, and the texture is drawn at the sheet's
 * aspect — so changing the shape slider, or picking a size preset, kept
 * mapping the old picture onto the new sheet until something about the art
 * itself changed: every item in the bowl drawn at the wrong height.
 */
function textureKey(doc: BannerDoc): string {
  const art = JSON.stringify(doc.items);
  return `${doc.id}|${doc.material}|${doc.bg ?? '-'}|${aspectOf(doc).toFixed(4)}|${art.length}|${hash(art)}`;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * How much of the artwork the sheet carries as its own light.
 *
 * Just over half keeps a design legible in any light — a tifo is the
 * brightest thing in the ground and must never go to mud on the far side of a
 * curve. But on a pale sheet that half, plus the floodlights, is more than
 * white: every texel clipped to the same value, the folds the surface puts in
 * the fabric had nothing left to shade, and a plain white banner read as a
 * white hole cut in the stand. So the glow backs off as the fabric gets
 * lighter, and a light sheet is lit mostly by the lights, like cloth.
 */
function glowFor(doc: BannerDoc): number {
  const hex = doc.bg ?? '#303030';
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0.58;
  const n = parseInt(m[1], 16);
  const luma = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return 0.58 * (1 - 0.55 * luma);
}

/** Where one of a flown banner's ropes is tied: the roof's leading edge. */
export interface RigPoint { x: number; y: number; z: number }

export function buildBannerRigs(
  bannerStore: BannerStore,
  frameFor: (stand: StandIndex, stands?: number) => StandFrame,
  /** Crowd fill 0..1, live: a banner over a full block rests on people. */
  crowdFill: () => number = () => 0,
): BannerRigLayer {
  const root = new THREE.Group();
  root.name = 'banners';
  const rigs = new Map<string, Rig>();
  const texCache = new Map<string, THREE.Texture>();
  let elapsed = 0;
  let selectedId: string | null = null;

  const INDICES = surfaceIndices();
  const UVS = surfaceUVs();
  const colU = new Float64Array(SURF_COLS);

  function texture(doc: BannerDoc): THREE.Texture {
    const key = textureKey(doc);
    const hit = texCache.get(key);
    if (hit) return hit;
    const canvas = bannerToCanvas(doc, { maxEdge: 1024, perforate: true, minShortEdge: 192 });
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    texCache.set(key, tex);
    if (texCache.size > 12) {
      for (const [k, t] of texCache) {
        if (k === key) continue;
        t.dispose();
        texCache.delete(k);
        if (texCache.size <= 12) break;
      }
    }
    return tex;
  }

  /**
   * Bring the rig's rest shape up to date, if anything it depends on moved.
   *
   * The slot is re-resolved on every store change (refresh), so a new slot
   * object means the document changed; the crowd, the wind and the reveal are
   * compared as numbers because they can change without one.
   */
  function ensureRest(rig: Rig): void {
    const crowd = crowdFill();
    // EASED, not linear. The easing curves were written and gate-tested and
    // then never reached the renderer, so every reveal ran at a constant
    // rate: an unroll that should start slow and run away as the roll pays
    // out crept down the stand instead, and a banner lowered on ropes
    // arrived without the settle that makes it read as having weight.
    const progress = revealEase(rig.doc.reveal, rig.prog);
    const doc = rig.doc;
    if (
      rig.restSlot === rig.slot && rig.restFrame === rig.frame && rig.restCrowd === crowd
      && rig.restProgress === progress && rig.restWind === doc.wind && rig.restKind === doc.kind
      && rig.restBar === doc.weightBar
    ) return;
    restSurface(doc, rig.slot, { frame: rig.frame, crowdFill: crowd, wind: doc.wind, progress }, rig.rest);
    rig.restSlot = rig.slot;
    rig.restFrame = rig.frame;
    rig.restCrowd = crowd;
    rig.restProgress = progress;
    rig.restWind = doc.wind;
    rig.restKind = doc.kind;
    rig.restBar = doc.weightBar;
    rig.ties = null;
  }

  function makeRig(doc: BannerDoc): Rig {
    const frame = frameFor(doc.slot.stand, doc.slot.stands);
    const slot = resolveSlot(doc, frame);
    const group = new THREE.Group();
    group.name = `banner:${doc.id}`;

    const pos = new Float32Array(SURF_VERTS * 3);
    const nrm = new Float32Array(SURF_VERTS * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(UVS, 2));
    geo.setIndex(new THREE.BufferAttribute(INDICES, 1));

    // Lit, with the artwork also carried as emission.
    //
    // It was unlit, and that is why a banner read as a painted board and why
    // the wind looked like nothing: with no shading term, moving the surface
    // changes no pixel except at the silhouette. The fabric was rippling the
    // whole time and there was no way to see it.
    //
    // Emission at just over half keeps the design legible in any light — a
    // tifo is the brightest thing in the ground and must never go to mud on
    // the far side of a curve — while the diffuse half picks up the
    // floodlights and, with it, every fold the wave puts in the sheet.
    const tex = texture(doc);
    // Opaque when the sheet is opaque.
    //
    // A solid banner with a background painted across it has no transparency
    // anywhere, and drawing it in the transparent pass anyway left it at the
    // mercy of render order — a stand full of seats showed faintly through
    // the fabric. Opaque means it sorts with everything else and writes
    // depth, so nothing behind it can reach the screen. Mesh fabric and a
    // banner left on a transparent background still blend, because those
    // really are see-through.
    const opaque = isOpaqueSheet(doc);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: glowFor(doc),
      roughness: 0.94,
      metalness: 0,
      side: THREE.DoubleSide,
      transparent: !opaque,
      alphaTest: opaque ? 0 : 0.02,
      depthWrite: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `banner-mesh:${doc.id}`;
    mesh.userData.bannerId = doc.id;
    mesh.frustumCulled = false;
    group.add(mesh);

    const outline = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.9, depthTest: false }),
    );
    outline.visible = false;
    outline.renderOrder = 6;
    outline.frustumCulled = false;
    (outline.geometry as THREE.BufferGeometry).setAttribute(
      'position', new THREE.BufferAttribute(new Float32Array((SURF_COLS + SURF_ROWS) * 4 * 3), 3),
    );
    group.add(outline);

    // Rope for anything flown, a weighted bar for anything with one in the
    // hem. Both are geometry the eye uses to read how the sheet is held.
    // Rope as geometry, not as lines.
    //
    // A `LineSegments` rope is one pixel wide at any distance, which in a
    // stadium reads as a scratch on the lens rather than as rigging. These
    // are thin cylinders: they catch the floodlights, they get thinner with
    // distance like everything else, and they can be seen to ARRIVE
    // somewhere.
    //
    // And a pole for each corner, shown where there is no roof to tie that
    // corner to. A rope has to end on something: on an open stand it used to
    // end at the back rail, lower than the sheet it was meant to hold up.
    const ropes: THREE.Mesh[] = [];
    const poles: THREE.Mesh[] = [];
    if (doc.kind === 'hanging') {
      const ropeMat = new THREE.MeshStandardMaterial({ color: ROPE_COLOR, roughness: 0.9, metalness: 0 });
      const poleMat = new THREE.MeshStandardMaterial({ color: POLE_COLOR, roughness: 0.6, metalness: 0.4 });
      for (let i = 0; i < 2; i++) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 5), ropeMat);
        m.frustumCulled = false;
        m.visible = false;
        ropes.push(m);
        group.add(m);
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 1, 10), poleMat);
        p.frustumCulled = false;
        p.visible = false;
        poles.push(p);
        group.add(p);
      }
    }
    let bar: THREE.Mesh | null = null;
    if (doc.weightBar) {
      bar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 1, 6),
        new THREE.MeshBasicMaterial({ color: BAR_COLOR }),
      );
      bar.frustumCulled = false;
      group.add(bar);
    }

    root.add(group);
    const rig: Rig = {
      doc, standOf: doc.slot.stand, standsOf: doc.slot.stands, kindOf: doc.kind, barOf: doc.weightBar,
      slot, frame, group, mesh, geo, mat, pos, nrm,
      rest: newSurfaceRest(), restSlot: null, restFrame: null, restCrowd: NaN, restProgress: NaN,
      restWind: NaN, restKind: null, restBar: false, ties: null,
      texKey: textureKey(doc), ropes, poles, bar, outline,
      prog: 1, playing: false, t0: 0, durationS: revealSeconds(doc, slot.size),
    };
    writeGeometry(rig);
    return rig;
  }

  /** One pass: vertices, normals, hardware, outline. */
  function writeGeometry(rig: Rig): void {
    if (!rig.frame.ok) return;
    ensureRest(rig);
    waveSurface(rig.rest, elapsed, rig.pos);
    buildNormals(rig.pos, rig.nrm);
    (rig.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (rig.geo.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
    rig.geo.computeBoundingSphere();
    updateHardware(rig);
    if (rig.outline.visible) updateOutline(rig);
  }

  function vert(rig: Rig, i: number, j: number, out: THREE.Vector3): THREE.Vector3 {
    const k = (j * SURF_COLS + i) * 3;
    return out.set(rig.pos[k], rig.pos[k + 1], rig.pos[k + 2]);
  }

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  /** Point a unit cylinder from `a` to `b`. */
  function aimRope(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
    const len = a.distanceTo(b);
    m.visible = len > 0.4;
    if (!m.visible) return;
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.scale.set(1, len, 1);
    m.quaternion.setFromUnitVectors(UP, vC.copy(b).sub(a).normalize());
  }

  function updateHardware(rig: Rig): void {
    if (rig.ropes.length) {
      // From the sheet's top corners BACK AND UP to the front of the roof, the
      // edge that is really there (StandFrame.roofTie). They were tied to a
      // height guessed from the top row, which on most grounds is above the
      // roof: two ropes through the ceiling, or ending in the air.
      //
      // The ties only move with the rest shape, so they are asked for once
      // with it rather than every frame. The corners do not wave, so where
      // they are now is where they stay.
      //
      // Asked for the height the corners END at, whatever the reveal has done
      // so far: what holds a corner does not change while it is hauled up.
      const topY = hangAnchorY(rig.frame, rig.slot);
      if (!rig.ties) {
        const ties: [RigPoint | null, RigPoint | null] = [null, null];
        for (let i = 0; i < 2; i++) {
          vert(rig, i === 0 ? 0 : SURF_COLS - 1, 0, vA);
          ties[i] = rig.frame.roofTie(i === 0 ? rig.slot.u0 : rig.slot.u1, vA.x, vA.z, topY);
        }
        rig.ties = ties;
      }
      vert(rig, 0, 0, vA);
      vert(rig, SURF_COLS - 1, 0, vB);
      const ax = vB.x - vA.x;
      const az = vB.z - vA.z;
      const al = Math.hypot(ax, az) || 1;
      for (let i = 0; i < 2; i++) {
        vert(rig, i === 0 ? 0 : SURF_COLS - 1, 0, vA);
        const tie = rig.ties[i];
        const pole = rig.poles[i];
        if (tie) {
          pole.visible = false;
          vB.set(tie.x, tie.y, tie.z);
          aimRope(rig.ropes[i], vA, vB);
          continue;
        }
        // No roof behind this corner: it is held by a pole standing on the ground.
        rig.ropes[i].visible = false;
        const out = (i === 0 ? -1 : 1) * POLE_ASIDE_M;
        const h = Math.max(1, topY + POLE_OVER_M);
        pole.visible = true;
        pole.position.set(vA.x + (ax / al) * out, h / 2, vA.z + (az / al) * out);
        pole.scale.set(1, h, 1);
      }
    }
    if (rig.bar) {
      vert(rig, 0, SURF_ROWS - 1, vA);
      vert(rig, SURF_COLS - 1, SURF_ROWS - 1, vB);
      const len = vA.distanceTo(vB);
      rig.bar.position.copy(vA).add(vB).multiplyScalar(0.5);
      rig.bar.scale.set(1, Math.max(0.1, len), 1);
      rig.bar.quaternion.setFromUnitVectors(UP, vC.copy(vB).sub(vA).normalize());
      // A bar in a hem that is still rolled up has nothing to be straight
      // along, so it only appears once the sheet is most of the way out.
      rig.bar.visible = rig.prog > 0.35;
    }
  }

  function updateOutline(rig: Rig): void {
    const g = rig.outline.geometry as THREE.BufferGeometry;
    const p = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    let k = 0;
    const seg = (ai: number, aj: number, bi: number, bj: number): void => {
      vert(rig, ai, aj, vA);
      vert(rig, bi, bj, vB);
      p[k++] = vA.x; p[k++] = vA.y; p[k++] = vA.z;
      p[k++] = vB.x; p[k++] = vB.y; p[k++] = vB.z;
    };
    for (let i = 1; i < SURF_COLS; i++) {
      seg(i - 1, 0, i, 0);
      seg(i - 1, SURF_ROWS - 1, i, SURF_ROWS - 1);
    }
    for (let j = 1; j < SURF_ROWS; j++) {
      seg(0, j - 1, 0, j);
      seg(SURF_COLS - 1, j - 1, SURF_COLS - 1, j);
    }
    while (k < p.length) p[k++] = p[k - 3];
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    g.computeBoundingSphere();
  }

  function disposeRig(r: Rig): void {
    root.remove(r.group);
    r.geo.dispose();
    r.mat.dispose();
    (r.outline.geometry as THREE.BufferGeometry).dispose();
    (r.outline.material as THREE.Material).dispose();
    for (const m of [...r.ropes, ...r.poles]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    if (r.bar) {
      r.bar.geometry.dispose();
      (r.bar.material as THREE.Material).dispose();
    }
  }

  function refresh(): void {
    const live = new Set(bannerStore.list().map((b) => b.id));
    for (const [id, r] of [...rigs]) {
      if (!live.has(id)) {
        disposeRig(r);
        rigs.delete(id);
      }
    }
    for (const doc of bannerStore.list()) {
      const existing = rigs.get(doc.id);
      if (!existing) {
        rigs.set(doc.id, makeRig(doc));
        continue;
      }
      // Nothing has to be rebuilt when a banner changes: the mesh has a fixed
      // topology and the shape is recomputed from the document every frame.
      // Moving a banner across the stand is a different `slot` and the same
      // vertices — which is why changing its size cannot break it any more.
      if (existing.standOf !== doc.slot.stand || existing.standsOf !== doc.slot.stands) {
        existing.frame = frameFor(doc.slot.stand, doc.slot.stands);
        existing.standOf = doc.slot.stand;
        existing.standsOf = doc.slot.stands;
      }
      const kindChanged = existing.kindOf !== doc.kind || existing.barOf !== doc.weightBar;
      if (kindChanged) {
        const prog = existing.prog;
        disposeRig(existing);
        const next = makeRig(doc);
        next.prog = prog;
        rigs.set(doc.id, next);
        continue;
      }
      existing.doc = doc;
      existing.slot = resolveSlot(doc, existing.frame);
      existing.durationS = revealSeconds(doc, existing.slot.size);
      existing.group.visible = doc.visible !== false;
      existing.mat.emissiveIntensity = glowFor(doc);
      const wantOpaque = isOpaqueSheet(doc);
      if (existing.mat.transparent === wantOpaque) {
        existing.mat.transparent = !wantOpaque;
        existing.mat.alphaTest = wantOpaque ? 0 : 0.02;
        existing.mat.needsUpdate = true;
      }
      const key = textureKey(doc);
      if (key !== existing.texKey) {
        const t = texture(doc);
        existing.mat.map = t;
        existing.mat.emissiveMap = t;
        existing.mat.needsUpdate = true;
        existing.texKey = key;
      }
      writeGeometry(existing);
    }
    applySelection();
  }

  function applySelection(): void {
    for (const [id, r] of rigs) {
      r.outline.visible = id === selectedId;
      if (r.outline.visible) updateOutline(r);
    }
  }

  const unsub = bannerStore.onChange(refresh);
  const unsubImg = onBannerImageReady(() => {
    for (const [, t] of texCache) t.dispose();
    texCache.clear();
    for (const r of rigs.values()) {
      const t = texture(r.doc);
      r.mat.map = t;
      r.mat.emissiveMap = t;
      r.mat.needsUpdate = true;
      r.texKey = textureKey(r.doc);
    }
  });
  refresh();

  /** Move every reveal on and redraw; true while one is still playing. */
  function advance(): boolean {
    let playing = false;
    for (const r of rigs.values()) {
      if (r.playing) {
        const raw = (elapsed - r.t0) / Math.max(0.2, r.durationS);
        r.prog = Math.max(0, Math.min(1, raw));
        if (raw >= 1) r.playing = false;
      }
      if (r.doc.visible === false) continue;
      if (r.playing) playing = true;
      writeGeometry(r);
    }
    return playing;
  }

  return {
    object: root,
    refresh,
    update(_elapsed, dt) {
      elapsed += dt;
      return advance();
    },
    play(id) {
      for (const [rid, r] of rigs) {
        if (id && rid !== id) continue;
        // A banner that is already up has no reveal. Playing one used to run
        // a linear unroll over the default duration — an animation of a thing
        // the panel had just said does not happen.
        if (r.doc.reveal === 'cut' || r.durationS <= 0) {
          r.playing = false;
          r.prog = 1;
          continue;
        }
        r.playing = true;
        r.t0 = elapsed;
        r.prog = 0;
      }
      advance();
    },
    revealState(id) {
      const r = rigs.get(id);
      return r ? { progress: r.prog, playing: r.playing } : null;
    },
    setProgress(id, p) {
      const r = rigs.get(id);
      if (!r) return;
      r.playing = false;
      r.prog = Math.max(0, Math.min(1, p));
      writeGeometry(r);
    },
    settle(seconds) {
      elapsed += Math.max(0, seconds);
      advance();
    },
    pick(raycaster) {
      const hits = raycaster.intersectObjects([...rigs.values()].map((r) => r.mesh), false);
      for (const h of hits) {
        const id = (h.object as THREE.Mesh).userData.bannerId as string | undefined;
        if (id) return id;
      }
      return null;
    },
    select(id) {
      selectedId = id;
      applySelection();
    },
    census() {
      let ropes = 0;
      let bars = 0;
      let poles = 0;
      for (const r of rigs.values()) {
        if (r.ropes.length) ropes++;
        if (r.bar) bars++;
        for (const p of r.poles) if (p.visible) poles++;
      }
      return { banners: rigs.size, ropes, nets: 0, bars, poles, particles: rigs.size * SURF_VERTS };
    },
    worstPenetration() {
      let worst = 0;
      for (const r of rigs.values()) {
        if (r.doc.visible === false || r.doc.kind !== 'stand' || !r.frame.ok) continue;
        columnsU(r.slot, r.frame, colU);
        // The sheet's rows sit where the REVEAL has put them. Measuring them
        // against the fully-unrolled heights says a half-unrolled banner is
        // two metres inside the terracing when it is lying on it perfectly —
        // the same mistake as a test that recomputes what it is checking.
        const covered = Math.max(0.0001, Math.min(1, revealEase(r.doc.reveal, r.prog)));
        for (let j = 0; j < SURF_ROWS; j += 4) {
          const frac = (j / (SURF_ROWS - 1)) * covered;
          const sv = Math.max(0, Math.min(1, r.slot.v1 + (r.slot.vBottom - r.slot.v1) * frac));
          for (let i = 0; i < SURF_COLS; i += 5) {
            const k = (j * SURF_COLS + i) * 3;
            const p = r.frame.pointAt(colU[i], sv);
            const n = r.frame.normalAt(colU[i], sv);
            const d = (r.pos[k] - p.x) * n.nx + (r.pos[k + 1] - p.y) * n.ny + (r.pos[k + 2] - p.z) * n.nz;
            if (SOLID_CLEARANCE - d > worst) worst = SOLID_CLEARANCE - d;
          }
        }
      }
      return Math.max(0, worst);
    },
    worstSag() {
      return 0;
    },
    bounds(id) {
      const r = rigs.get(id);
      if (!r) return null;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity;
      let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let k = 0; k < r.pos.length; k += 3) {
        if (r.pos[k] < x0) x0 = r.pos[k];
        if (r.pos[k] > x1) x1 = r.pos[k];
        if (r.pos[k + 1] < y0) y0 = r.pos[k + 1];
        if (r.pos[k + 1] > y1) y1 = r.pos[k + 1];
        if (r.pos[k + 2] < z0) z0 = r.pos[k + 2];
        if (r.pos[k + 2] > z1) z1 = r.pos[k + 2];
      }
      return isFinite(x0)
        ? { min: [x0, y0, z0] as [number, number, number], max: [x1, y1, z1] as [number, number, number] }
        : null;
    },
    dispose() {
      unsub();
      unsubImg();
      for (const r of rigs.values()) disposeRig(r);
      rigs.clear();
      for (const [, t] of texCache) t.dispose();
      texCache.clear();
    },
  };
}
