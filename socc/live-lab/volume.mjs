import { createHash, randomUUID } from 'node:crypto';
import { constants, copyFileSync, createReadStream, existsSync, fstatSync, ftruncateSync, fsyncSync, lstatSync,
  mkdirSync, openSync, closeSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const size = 768 * 1024 ** 2;
const identifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function privateDirectory(directory) {
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid!==process.getuid() || (stat.mode&0o777)!==0o700 ||
      realpathSync(directory)!==directory) throw Error('An owned, canonical private lab directory is required');
}
function privateFile(file) {
  const stat=lstatSync(file);
  if (!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o600||stat.nlink!==1) throw Error('Invalid lab volume file ownership');
  return stat;
}
export function claimVolume(directory) {
  privateDirectory(directory);
  const lock=join(directory,'.volume-owner');
  if(existsSync(lock)) {
    const identity=privateFile(lock);
    const owner=Number(readFileSync(lock,'utf8'));
    if(!Number.isSafeInteger(owner)||owner<2)throw Error('Invalid lab volume lock');
    try {process.kill(owner,0);throw Error('Lab volume is in use');}
    catch(error){if(error.code!=='ESRCH')throw error;}
    if(privateFile(lock).ino!==identity.ino||Number(readFileSync(lock,'utf8'))!==owner)throw Error('Lab volume ownership changed');
    unlinkSync(lock);
  }
  writeFileSync(lock,String(process.pid),{mode:0o600,flag:'wx',flush:true});
  const identity=privateFile(lock);
  process.on('exit',()=>{
    if(existsSync(lock)&&lstatSync(lock).ino===identity.ino)unlinkSync(lock);
  });
}
export function readVolume(directory) {
  const manifest=join(directory,'volume.json');
  const image=join(directory,'services.raw');
  if (!existsSync(manifest) && !existsSync(image)) return null;
  privateDirectory(directory);
  privateFile(manifest);
  const record=JSON.parse(readFileSync(manifest,'utf8'));
  const disk=privateFile(image);
  if (record.version!==1||!identifier.test(record.id)||record.bytes!==size||disk.size!==size||
      record.device!==disk.dev||record.inode!==disk.ino||typeof record.initialized!=='boolean') throw Error('Lab volume identity mismatch');
  return {...record,image,manifest};
}
function writeManifest(manifest, record) {
  const temporary=manifest+'.new-'+randomUUID();
  writeFileSync(temporary,JSON.stringify(record),{mode:0o600,flag:'wx',flush:true});
  renameSync(temporary,manifest);
}
export function markVolumeInitialized(volume) {
  const {image,manifest,...record}=volume;
  if(!record.initialized)writeManifest(manifest,{...record,initialized:true});
}
function create(directory, snapshot) {
  privateDirectory(directory);
  const image=join(directory,'services.raw'), manifest=join(directory,'volume.json');
  if (existsSync(image)||existsSync(manifest)) throw Error('Destination already contains lab storage');
  if (snapshot) copyFileSync(snapshot.image,image,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE);
  const fd=openSync(image,snapshot?'r':'wx',0o600);
  try {
    if(!snapshot)ftruncateSync(fd,size);
    if(!snapshot)fsyncSync(fd);
    const disk=fstatSync(fd);
    writeManifest(manifest,{version:1,id:snapshot?.id??randomUUID(),bytes:size,device:disk.dev,inode:disk.ino,
      initialized:!!snapshot});
  } finally {closeSync(fd);}
  return readVolume(directory);
}
async function checksum(path) {
  const hash=createHash('sha256');
  for await(const block of createReadStream(path))hash.update(block);
  return hash.digest('hex');
}
function canonical(path) {
  return realpathSync(resolve(path));
}
if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  const [command, dir, argument]=process.argv.slice(2);
  const directory=canonical(dir);
  privateDirectory(directory);
  claimVolume(directory);
  const volume=readVolume(directory);
  if(command==='create') {
    if(!volume) create(directory);
  } else if(command==='backup'||command==='factory-reset') {
    if(!volume?.initialized)throw Error('A verified initialized volume is required');
    if(command==='factory-reset'&&process.env.SOCC_VOLUME_CONFIRM!=='archive-and-reset') throw Error('Explicit factory reset confirmation is required');
    const archive=join(directory,'volume-'+randomUUID());
    mkdirSync(archive,{mode:0o700});
    const copy=create(archive,volume);
    writeFileSync(join(archive,'checksum.sha256'),await checksum(copy.image),{mode:0o600,flag:'wx',flush:true});
    if(command==='factory-reset') {
      // Keep the old backing file and its ownership record as a second recovery copy.
      renameSync(volume.image,join(archive,'original.raw'));
      renameSync(volume.manifest,join(archive,'original.json'));
      create(directory);
    }
    process.stdout.write(archive+'\n');
  } else if(command==='restore') {
    const source=canonical(argument);
    const backup=readVolume(source);
    const seal=join(source,'checksum.sha256');
    privateFile(seal);
    if(!backup?.initialized||await checksum(backup.image)!==readFileSync(seal,'utf8').trim()) throw Error('Backup integrity check failed');
    create(directory,backup);
  } else throw Error('Unknown volume operation');
}
