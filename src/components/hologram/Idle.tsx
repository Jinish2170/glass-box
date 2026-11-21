"use client";

import { Canvas } from "@react-three/fiber";
import { Emitter, Placeholder } from "./kit";
import { PAGE_W } from "./holo";
import { Rig } from "./scroll";

const BAND = 2.6; // the same stage the scan uses, so the landing and the scan look like one place
const WAITING = [0, 0, 0, 0, 0, 0];
const ROOM = { left: 0, right: 0, top: 12, bottom: 72 }; // the emitter's near rim sits below its centre
const TARGET: [number, number, number] = [0, -0.35, 0];

/** Before a scan: the emitter with its six stages dark, and the outline of the page it is waiting for. */
export default function Idle() {
  return (
    <Canvas camera={{ position: [0, 0.8, 9.4], fov: 30 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }} aria-hidden>
      <Rig width={PAGE_W.phone + 0.6} height={BAND * 1.8 + 1.1} cardPx={0} insets={ROOM} target={TARGET} />
      <Emitter y={-(BAND + 0.35)} radius={PAGE_W.phone * 0.7} progress={WAITING} />
      <Placeholder planeW={PAGE_W.phone} height={BAND * 1.6} />
    </Canvas>
  );
}
