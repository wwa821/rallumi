import { DatabaseSync } from 'node:sqlite';

// Windows has no lsof. Track actual connections in this test service only.
// openDatabase always runs initialization pragmas via exec().
const connections = new Set();
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (...args) {
  connections.add(this);
  return exec.apply(this, args);
};
process.on('message', message => {
  if (message === 'sqlite-handles') process.send([...connections].filter(db => db.isOpen).length);
});
