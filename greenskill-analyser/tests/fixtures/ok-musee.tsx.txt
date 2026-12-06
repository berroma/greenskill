// Code sain, inspiré du musée de l'équipe : le détecteur ne doit RIEN signaler ici.
import * as THREE from 'three';
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
const PIECES = [{ kind: 'a', year: 2 }];
export const archives = PIECES.filter((p) => p.kind === 'a').sort((a, b) => a.year - b.year);
const makeGlass = () =>
  new THREE.MeshBasicMaterial({ color: 'white' });
export function Bulle({ size }: { size: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const m = useMemo(
    () => ({
      glass: new THREE.MeshBasicMaterial({ color: 'white' }),
    }),
    [],
  );
  useFrame(() => {
    ref.current?.scale.setScalar(size);
    ref.current?.quaternion.setFromAxisAngle(UP, size);
  });
  return <mesh ref={ref} material={m.glass ?? makeGlass()} />;
}
declare const UP: THREE.Vector3;
