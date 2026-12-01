import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const data = JSON.parse(readFileSync('public/assets/animations/reyes_anims.json', 'utf8')) as {
  clips: { name: string; duration: number; tracks: { name: string }[] }[];
  meta: Record<string, Record<string, number>>;
};

// Every bone of the Meshy rig that animation or the procedural overlays touch. A bone missing
// here is never reset by the mixer, so overlay rotations on it pile up frame after frame.
const BONES = ['Hips', 'Spine02', 'Spine01', 'Spine', 'neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
const EXPECTED = ['Idle', 'Walking', 'Running', 'Crouched_Walking', 'Low_Crawl', 'Jump', 'Running_Jump', 'Jumping', 'Front_Flip', 'Hard_Landing', 'Falling_To_Roll', 'Sprint_To_Backslide', 'Belly_Dance', 'Macarena_Dance', 'Pulling_A_Rope', 'Floating', 'Climbing'];

describe('baked animation data', () => {
  it('contains all 17 supplied clips', () => {
    expect(data.clips.map((c) => c.name).sort()).toEqual([...EXPECTED].sort());
  });

  it('animates every rig bone in every clip', () => {
    for (const c of data.clips) {
      const animated = new Set(c.tracks.map((t) => t.name.split('.')[0]));
      for (const b of BONES) expect(animated.has(b), `${c.name} is missing ${b}`).toBe(true);
    }
  });

  it('has the gameplay timing the animator relies on', () => {
    for (const n of ['Jump', 'Running_Jump']) expect(data.meta[n].land).toBeGreaterThan(data.meta[n].takeoff);
    for (const n of ['Hard_Landing', 'Falling_To_Roll']) expect(data.meta[n].recovered).toBeGreaterThan(data.meta[n].impact);
    expect(data.meta.Sprint_To_Backslide.slideEnd).toBeGreaterThan(data.meta.Sprint_To_Backslide.slideStart);
    // Climb path: starts with the hips about a metre below the ledge and ends above it, past the edge.
    const path = (data.meta.Climbing as unknown as { path: number[][] }).path;
    expect(path[0][1]).toBeLessThan(-0.8);
    expect(path[path.length - 1][1]).toBeGreaterThan(0.2);
    expect(path[path.length - 1][2]).toBeGreaterThan(0.2);
  });
});
