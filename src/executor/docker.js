import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNTIME } from '../utils/env.js';
import { log } from '../utils/logger.js';

const exec = promisify(execFile);

export function storeDir(storeId) {
  const dir = join(RUNTIME, storeId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function composeFile(storeId) {
  return join(storeDir(storeId), 'docker-compose.yml');
}

function composeYaml(port) {
  return `services:
  db:
    image: mariadb:10.11
    environment:
      MYSQL_DATABASE: wordpress
      MYSQL_USER: wp
      MYSQL_PASSWORD: wp
      MYSQL_ROOT_PASSWORD: root
    healthcheck:
      test: ["CMD", "healthcheck.sh", "--connect", "--innodb_initialized"]
      interval: 5s
      timeout: 3s
      retries: 30

  wp:
    image: wordpress:php8.2-apache
    depends_on:
      db:
        condition: service_healthy
    environment:
      WORDPRESS_DB_HOST: db
      WORDPRESS_DB_USER: wp
      WORDPRESS_DB_PASSWORD: wp
      WORDPRESS_DB_NAME: wordpress
    ports:
      - "127.0.0.1:${port}:80"
    volumes:
      - wp_data:/var/www/html
      - wp_tmp:/tmp

  wpcli:
    image: wordpress:cli-php8.2
    command: ["sleep", "infinity"]
    depends_on:
      db:
        condition: service_healthy
    environment:
      WORDPRESS_DB_HOST: db
      WORDPRESS_DB_USER: wp
      WORDPRESS_DB_PASSWORD: wp
      WORDPRESS_DB_NAME: wordpress
    user: "33:33"
    volumes:
      - wp_data:/var/www/html
      - wp_tmp:/tmp

volumes:
  wp_data:
  wp_tmp:
`;
}

export function allocatePort(storeId) {
  let hash = 0;
  for (const c of storeId) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return String(8080 + (hash % 50));
}

async function compose(args, cwd) {
  const { stdout } = await exec('docker', ['compose', '-f', composeFile(basename(cwd)), ...args], {
    cwd,
    windowsHide: true,
    shell: false
  });
  return stdout;
}

function basename(p) {
  return p.split(/[\\/]/).pop();
}

export async function up(storeId) {
  const dir = storeDir(storeId);
  const port = allocatePort(storeId);
  writeFileSync(composeFile(storeId), composeYaml(port));
  log.info(`Provisioning Docker WP stack for "${storeId}" on port ${port}...`);
  await compose(['up', '-d', '--wait'], dir);
  log.info('Containers healthy.');
  return { dir, port };
}

export async function down(storeId, { keepVolumes = true } = {}) {
  const dir = storeDir(storeId);
  const args = ['down'];
  if (!keepVolumes) args.push('-v');
  await compose(args, dir);
  log.info(`Stack down (${keepVolumes ? 'volumes kept' : 'volumes destroyed'}).`);
}
