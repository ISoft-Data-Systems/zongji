const { it, before } = require('node:test');
const assert = require('node:assert');
const ZongJi = require('../');
const settings = require('./settings/mysql');
const testDb = require('./helpers');

const initDb = () => new Promise((resolve, reject) => {
  testDb.init(err => err ? reject(err) : resolve());
});

const execute = queries => new Promise((resolve, reject) => {
  testDb.execute(queries, (err, result) => err ? reject(err) : resolve(result));
});

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

before(initDb);

it('getStreamState reports activity the consumer filters out', { timeout: 15000 }, async () => {
  const watchedTable = 'stream_state_watched';
  const unwatchedTable = 'stream_state_unwatched';
  await execute([
    `CREATE TABLE ${watchedTable} (col INT UNSIGNED)`,
    `CREATE TABLE ${unwatchedTable} (col INT UNSIGNED)`,
  ]);

  const zongji = new ZongJi(settings.connection);
  const eventLog = [];

  try {
    await new Promise((resolve, reject) => {
      zongji.on('error', reject);
      zongji.on('ready', () => {
        // Let the setup events sent on connect arrive first
        delay(500).then(async () => {
          const startState = zongji.getStreamState();
          eventLog.splice(0, eventLog.length);

          // Rows in an unwatched table plus a DDL statement: nothing is emitted
          await execute([
            `INSERT INTO ${unwatchedTable} (col) VALUES (10)`,
            `ALTER TABLE ${unwatchedTable} ADD COLUMN note VARCHAR(10)`,
          ]);
          await delay(1000);

          const endState = zongji.getStreamState();
          assert.equal(eventLog.length, 0);
          assert.ok(endState.lastEventAt > startState.lastEventAt);
          assert.ok(endState.cachedPosition.position > startState.cachedPosition.position);

          // The returned position is a copy, not zongji's internal object
          endState.cachedPosition.position = 0;
          assert.notEqual(zongji.getStreamState().cachedPosition.position, 0);
          resolve();
        }).catch(reject);
      });
      zongji.on('binlog', event => eventLog.push(event));

      zongji.start({
        startAtEnd: true,
        includeEvents: ['rotate', 'tablemap', 'writerows', 'updaterows', 'deleterows'],
        includeSchema: { [settings.connection.database]: [watchedTable] },
      });
    });
  } finally {
    zongji.stop();
  }
});

it('getStreamState lastEventAt is null before any event', { timeout: 15000 }, async () => {
  const zongji = new ZongJi(settings.connection);

  try {
    await new Promise((resolve, reject) => {
      zongji.on('error', reject);
      zongji.start({ startAtEnd: true });
      // start() resets the state synchronously, before any event can arrive
      try {
        assert.equal(zongji.getStreamState().lastEventAt, null);
      } catch (e) {
        return reject(e);
      }
      zongji.on('ready', resolve);
    });
  } finally {
    zongji.stop();
  }
});
