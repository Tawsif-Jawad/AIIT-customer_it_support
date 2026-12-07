const { rmSync } = require('node:fs');

// Keep the vendor runtime filesystem and package inventory. Remove npm and its
// source-build helper before copying the filesystem into the final image.
for (const tool of ['npm', 'npx', 'node-gyp']) {
  for (const directory of ['/usr/bin', '/usr/local/bin', '/usr/lib/node_modules', '/usr/local/lib/node_modules']) {
    rmSync(`${directory}/${tool}`, {force: true, recursive: true});
  }
}
rmSync(__filename);
