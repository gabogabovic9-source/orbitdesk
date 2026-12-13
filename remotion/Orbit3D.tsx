import { ThreeCanvas } from "@remotion/three";
import { useCurrentFrame, useVideoConfig } from "remotion";

/** Simple 3D planet with an orbiting moon. Only used when a brief needs 3D. */
export const Orbit3D: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const a = frame / 40;
  return (
    <ThreeCanvas width={width} height={height} style={{ position: "absolute" }} camera={{ position: [0, 2.2, 9], fov: 45 }}>
      <ambientLight intensity={0.25} />
      <pointLight position={[8, 4, 6]} intensity={180} />
      <mesh position={[0, 1.2, 0]} rotation={[0.3, frame / 90, 0]}>
        <sphereGeometry args={[1.0, 64, 64]} />
        <meshStandardMaterial color="#3b6fd6" roughness={0.7} />
      </mesh>
      <mesh position={[Math.cos(a) * 1.55, 1.2 + Math.sin(a) * 0.3, Math.sin(a) * 1.55]}>
        <sphereGeometry args={[0.26, 32, 32]} />
        <meshStandardMaterial color="#d8d8d8" roughness={0.9} />
      </mesh>
      <mesh position={[0, 1.2, 0]} rotation={[Math.PI / 2 - 0.19, 0, 0]}>
        <torusGeometry args={[1.57, 0.012, 8, 128]} />
        <meshBasicMaterial color="#8fb3ff" transparent opacity={0.5} />
      </mesh>
    </ThreeCanvas>
  );
};
