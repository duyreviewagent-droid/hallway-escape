// The black figure: a tall, too-thin body built from capsules, animated procedurally.
import * as THREE from 'three';

export function makeFigure() {
  const skin = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.72, metalness: 0.0, specularIntensity: 0.18, sheen: 0.15, sheenRoughness: 0.5, sheenColor: 0x303438 });
  // lumpy, organic surfaces instead of clean shapes
  const lumpy = (g, amt) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const n = Math.sin(x * 37 + y * 11) * Math.sin(y * 29 - z * 17) * Math.sin(z * 41 + x * 13); const k = 1 + n * amt; p.setXYZ(i, x * k, y * (1 + n * amt * 0.3), z * k); } g.computeVertexNormals(); return g; };
  const root = new THREE.Group();
  const J = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
  const limb = (parent, len, r0, r1) => {
    const g = lumpy(new THREE.CylinderGeometry(r1, r0, len, 10, 6), 0.18); g.translate(0, -len / 2, 0);
    const m = new THREE.Mesh(g, skin); parent.add(m);
    const k = new THREE.Mesh(new THREE.SphereGeometry(r0 * 1.05, 10, 8), skin); parent.add(k);
    return m;
  };
  const hips = J(root, 0, 1.12, 0);
  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), skin); pelvis.scale.set(1.15, 0.7, 0.75); hips.add(pelvis);
  const spine = J(hips, 0, 0.05, 0);
  const torsoG = lumpy(new THREE.CapsuleGeometry(0.12, 0.44, 8, 16), 0.12); torsoG.translate(0, 0.3, 0);
  const torso = new THREE.Mesh(torsoG, skin); torso.scale.set(1.1, 1, 0.6); spine.add(torso);
  // ribs showing through (bumps)
  const chest = J(spine, 0, 0.62, 0); chest.rotation.x = 0.12;
  const neck = J(chest, 0, 0.05, 0.01);
  const neckM = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.05, 0.26, 10).translate(0, 0.13, 0), skin); neck.add(neckM);
  const head = J(neck, 0, 0.25, 0.01);
  const skull = new THREE.Mesh(lumpy(new THREE.SphereGeometry(0.13, 24, 18), 0.07), skin); skull.scale.set(0.86, 1.4, 0.98); skull.position.y = 0.11; head.add(skull);
  const jaw = J(head, 0, 0.03, 0.02);
  const jawM = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 10), skin); jawM.scale.set(1, 0.7, 1.05); jawM.position.set(0, -0.03, 0.03); jaw.add(jawM);
  // the face: two pinprick eyes and a long dark-red mouth (all on +Z)
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const eyes = [];
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), eyeMat); e.position.set(s * 0.042, 0.15, 0.122); head.add(e); eyes.push(e); }
  const mouthMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 8), mouthMat); mouth.scale.set(1.0, 0.22, 0.25); mouth.position.set(0, 0.03, 0.118); head.add(mouth);
  const gum = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.005, 6, 24), new THREE.MeshStandardMaterial({ color: 0x120000, roughness: 0.25 })); gum.position.set(0, 0.03, 0.12); gum.scale.set(1, 0.3, 1); head.add(gum);
  // teeth
  const toothMat = new THREE.MeshStandardMaterial({ color: 0x9c9384, roughness: 0.5 });
  const teeth = new THREE.Group(); head.add(teeth);
  for (let i = 0; i < 15; i++) { const x = -0.07 + i * 0.01, z = 0.128 - Math.abs(x) * 0.35; const t = new THREE.Mesh(new THREE.ConeGeometry(0.005, 0.02 + Math.random() * 0.012, 4), toothMat); t.position.set(x, 0.042, z); t.rotation.x = Math.PI; teeth.add(t); }
  const lowTeeth = new THREE.Group(); head.add(lowTeeth);
  for (let i = 0; i < 13; i++) { const x = -0.06 + i * 0.01, z = 0.126 - Math.abs(x) * 0.35; const t = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.018 + Math.random() * 0.01, 4), toothMat); t.position.set(x, 0.018, z); lowTeeth.add(t); }
  // wet blood running from the corners of the mouth down the chin and neck
  const bloodMat = new THREE.MeshStandardMaterial({ color: 0x3a0202, roughness: 0.12, metalness: 0.1 });
  for (const [x, len] of [[-0.06, 0.09], [-0.03, 0.05], [0.015, 0.12], [0.055, 0.07]]) { const d = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.003, len, 5).translate(0, -len / 2, 0), bloodMat); d.position.set(x, 0.02, 0.118 - Math.abs(x) * 0.3); d.rotation.x = -0.25; head.add(d); }

  const arms = [], legs = [];
  for (const s of [-1, 1]) {
    const sh = J(chest, s * 0.2, -0.02, 0);
    const shM = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), skin); sh.add(shM);
    limb(sh, 0.42, 0.048, 0.036);
    const el = J(sh, 0, -0.42, 0);
    limb(el, 0.52, 0.036, 0.024);
    const hand = J(el, 0, -0.52, 0);
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.022), skin); palm.position.y = -0.04; hand.add(palm);
    const fingers = [];
    for (let f = 0; f < 4; f++) {
      const fg = J(hand, (f - 1.5) * 0.013, -0.085, 0);
      const fl = 0.2 + (f === 1 || f === 2 ? 0.05 : 0);
      limb(fg, fl, 0.007, 0.004);
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.045, 5).translate(0, -0.0225, 0), toothMat); claw.position.y = -fl; claw.rotation.x = 0.35; fg.add(claw);
      fingers.push(fg);
    }
    arms.push({ sh, el, hand, fingers, s });
    const hip = J(hips, s * 0.11, -0.04, 0);
    limb(hip, 0.52, 0.064, 0.042);
    const kn = J(hip, 0, -0.52, 0);
    limb(kn, 0.52, 0.042, 0.03);
    const ft = J(kn, 0, -0.52, 0);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.2), skin); foot.position.set(0, -0.02, 0.06); ft.add(foot);
    legs.push({ hip, kn, ft, s });
  }
  root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  hips.scale.setScalar(1.1);

  const F = {
    gum, neckM, root, head, neck, jaw, chest, spine, hips, arms, legs, eyes, eyeMat, mouthMat, skin,
    phase: 0, headYaw: 0, jitter: 0, stretch: 1, tilt: 0, spasm: 0,
    pose(t, dt, mode, speed) {
      // mode: idle | run | lunge
      const jit = (a) => (Math.random() - 0.5) * a;
      if (mode === 'run') {
        F.phase += dt * speed * 1.75;
        const p = F.phase;
        hips.position.y = 1.12 + Math.abs(Math.sin(p)) * 0.07;
        spine.rotation.x = 0.42 + Math.sin(p * 2) * 0.05;
        spine.rotation.y = Math.sin(p) * 0.25;
        for (const L of legs) {
          const q = p + (L.s > 0 ? 0 : Math.PI);
          L.hip.rotation.x = -Math.sin(q) * 0.95 - 0.25;
          L.kn.rotation.x = Math.max(0, Math.cos(q)) * 1.5 + 0.2;
          L.ft.rotation.x = -0.3;
        }
        for (const A of arms) {
          const q = p + (A.s > 0 ? Math.PI : 0);
          A.sh.rotation.x = -Math.sin(q) * 1.1 - 0.2;
          A.sh.rotation.z = A.s * 0.25;
          A.el.rotation.x = -0.9 - Math.max(0, Math.sin(q)) * 0.6;
          if (F.spasm > 0) { A.sh.rotation.x = -1.9 + jit(0.5); A.sh.rotation.z = A.s * (0.5 + jit(0.4)); A.el.rotation.x = -0.2 + jit(0.4); }
          for (const fg of A.fingers) fg.rotation.x = -0.3 + jit(0.6);
        }
        neck.rotation.x = -0.35 + jit(0.25); neck.rotation.z = Math.sin(p * 0.5) * 0.45 + jit(0.35);
        jaw.rotation.x = 0.45 + jit(0.3); mouth.scale.set(1.5, 0.9, 0.3); mouth.position.y = 0.01; gum.scale.set(1.55, 0.95, 1); gum.position.y = 0.01;
        if (F.spasm > 0) { F.spasm -= dt; spine.rotation.z = jit(0.5); neck.rotation.x += jit(0.8); }
      } else if (mode === 'lunge') {
        hips.position.y = 1.0; spine.rotation.x = 0.55; spine.rotation.y = jit(0.1);
        for (const A of arms) { A.sh.rotation.x = -2.0 + jit(0.2); A.sh.rotation.z = A.s * 0.5; A.el.rotation.x = -0.3; for (const fg of A.fingers) fg.rotation.x = 0.5 + jit(0.4); }
        for (const L of legs) { L.hip.rotation.x = L.s > 0 ? -0.6 : 0.3; L.kn.rotation.x = 0.6; }
        neck.rotation.x = -0.55 + jit(0.4); neck.rotation.z = jit(0.6);
        jaw.rotation.x = 1.0 + jit(0.25); mouth.scale.set(1.3, 1.8, 0.3); mouth.position.y = -0.01; gum.scale.set(1.4, 1.9, 1); gum.position.y = -0.01;
        teeth.position.set(0, 0.034, 0.012); lowTeeth.position.set(0, -0.112, 0.012);
      } else {
        hips.position.y = 1.16 + Math.sin(t * 1.3) * 0.006;
        spine.rotation.x = 0.06 + Math.sin(t * 0.9) * 0.01; spine.rotation.y = 0;
        for (const L of legs) { L.hip.rotation.x = 0; L.kn.rotation.x = 0.04; L.ft.rotation.x = 0; L.hip.rotation.z = L.s * 0.03; }
        for (const A of arms) {
          A.sh.rotation.x = 0.05; A.sh.rotation.z = A.s * 0.08; A.el.rotation.x = -0.12;
          for (let i = 0; i < A.fingers.length; i++) A.fingers[i].rotation.x = 0.15 + Math.sin(t * 9 + i * 1.7 + A.s) * 0.12 * (Math.random() < 0.3 ? 1 : 0.3);
        }
        neck.rotation.x = 0.28; neck.rotation.z = 0.18 + Math.sin(t * 0.6) * 0.05; jaw.rotation.x = 0.05; mouth.scale.set(1.6, 0.36, 0.25); mouth.position.y = 0.03; gum.scale.set(1.65, 0.42, 1); gum.position.y = 0.03; teeth.position.set(0, 0, 0); lowTeeth.position.set(0, 0, 0);
      }
      if (mode === 'run') { teeth.position.set(0, 0.002, 0.004); lowTeeth.position.set(0, -0.03, 0.004); }
      if (mode === 'loom') { // bent right over you, face down at yours
        spine.rotation.x = 0.5; neck.rotation.x = 0.55; neck.rotation.z = 0; jaw.rotation.x = 0.6;
        for (const A of arms) { A.sh.rotation.x = -0.7; A.sh.rotation.z = A.s * 0.35; A.el.rotation.x = -0.6; }
        mouth.scale.set(1.4, 1.3, 0.3); mouth.position.y = 0.0; gum.scale.set(1.45, 1.4, 1); gum.position.y = 0.0;
        teeth.position.set(0, 0.02, 0.012); lowTeeth.position.set(0, -0.075, 0.012);
      }
      neckM.scale.y = F.stretch;
      head.position.y = 0.25 * F.stretch;
      head.rotation.y = F.headYaw;
      head.rotation.z = F.tilt + (F.jitter ? jit(F.jitter) : 0);
    },
  };
  return F;
}
