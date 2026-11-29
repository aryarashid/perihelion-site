import { parseGLB } from "./gltf.js";

/**
 * Baked models. Every file here comes out of `scripts/assets/bake.py`:
 * centred on the origin, fitted inside a unit sphere, +Y up, nose toward -Z,
 * textures embedded as JPEG. The game must look whole without any of them,
 * so a model that fails to load leaves the procedural picture in its place.
 *
 * Keys are the names routes and the scene use (`model: "gate"`).
 */
export const MODELS = {
  courier: "assets/models/courier.glb",
  gate: "assets/models/gate.glb",
  orrery: "assets/models/orrery.glb",
  lighthouse: "assets/models/lighthouse.glb",
  shard: "assets/models/shard.glb",
  rock: "assets/models/rock.glb",
  toll: "assets/models/toll.glb",
};

/**
 * Fetch and parse every model after the first frame. `onModel(name, parsed)`
 * fires as each arrives. Failures are logged once and skipped.
 */
export function loadModels(onModel, names = Object.keys(MODELS)) {
  return Promise.all(names.map(async (name) => {
    try {
      const response = await fetch(MODELS[name]);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      onModel(name, parseGLB(await response.arrayBuffer()));
    } catch (error) {
      console.info(`Perihelion: model ${name} not loaded (${error.message}). Drawing without it.`);
    }
  }));
}
