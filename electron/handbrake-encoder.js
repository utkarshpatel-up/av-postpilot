const fs = require('fs');
const path = require('path');
const { EncoderQueue, outputName } = require('./encoder');
const { HandBrake, FILE_VIDEO, mkdirp } = require('./handbrake');
const { copyVerified, fmt } = require('./renders');

class HandBrakeEncoder extends EncoderQueue {
  constructor({ getSettings, defaultReportDir, log, notifier, onQueueDone, engine, ...queue }) {
    super({ ...queue, supported: FILE_VIDEO });
    Object.assign(this, { getSettings, defaultReportDir, log, notifier, onQueueDone });
    this.engine = engine || new HandBrake({ getSettings, log });
    this.engine.onChange = () => this.onChange();
  }

  addGroup(fields = {}) {
    const { presetFile, outputDir, lutFile } = this.getSettings();
    return super.addGroup({ preset: presetFile, dir: outputDir, lut: lutFile, ...fields });
  }

  effective(group, item) {
    return { ...super.effective(group, item), lut: group.lut || '' };
  }

  async start(onStarted = () => {}) {
    if (this.running) return { ok: false, error: 'Already running' };
    const jobs = [];
    const conversions = new Map();
    const cfg = this.getSettings();
    try {
      for (const group of this.groups) {
        for (const item of group.items) {
          if (item.state !== 'waiting') continue;
          const { preset, dir, lut } = this.effective(group, item);
          if (!preset || !dir) throw Error(`"${path.basename(item.file)}" has no preset or output folder`);
          if (/[<>:"/\\|?*]/.test(group.suffix)) throw Error(`The filename suffix for "${group.name}" contains an invalid character`);
          if (group.copyEnabled && (!group.copyDir || !fs.statSync(group.copyDir, { throwIfNoEntry: false })?.isDirectory())) {
            throw Error(`Copy folder is not reachable for group "${group.name}"`);
          }
          const key = JSON.stringify([preset, lut]);
          if (!conversions.has(key)) conversions.set(key, this.engine.prepareQueued(path.resolve(preset), lut && path.resolve(lut)));
          jobs.push({ group, item, dir: path.resolve(dir), preset: path.resolve(preset), config: conversions.get(key),
            suffix: group.suffix, copyDir: group.copyEnabled ? path.resolve(group.copyDir) : '' });
        }
      }
      if (!jobs.length) throw Error('Nothing waiting in the queue');
      const reports = cfg.reportDir || this.defaultReportDir;
      mkdirp(reports);
      this.engine.reportFile = path.join(reports, `log_handbrake_encoder_${Date.now()}.txt`);
    } catch (err) {
      return { ok: false, error: err.message };
    }

    this.running = true;
    this.stopping = false;
    const started = Date.now();
    let done = 0, failed = 0, copyFailed = 0;
    this.onChange();
    onStarted();
    try {
      for (const job of jobs) {
        if (this.stopping) break;
        const { group, item } = job;
        if (!this.groups.includes(group) || !group.items.includes(item) || item.state !== 'waiting') continue;
        const result = await this.encodeOne(job);
        if (result === 'failed') failed++;
        else {
          done++;
          if (result === 'copy failed') copyFailed++;
        }
      }
    } finally {
      const stopped = this.stopping;
      this.running = false;
      this.stopping = false;
      this.changed();
      const msg = `HandBrake Encoder ${stopped ? 'stopped' : 'finished'}: ${done} done, ${failed} failed${copyFailed ? `, ${copyFailed} copies failed` : ''} in ${fmt(Date.now() - started)}`;
      this.engine.report(msg);
      this.log(failed || copyFailed ? 'warn' : 'info', msg);
      this.notifier?.notify('handbrakeDone', `🎞️ ${msg}`);
      if (!stopped && !copyFailed && done > 0) this.onQueueDone?.(this.getSettings().afterQueue, 'HandBrake conversion');
    }
    return { ok: true, done, failed, copyFailed };
  }

  async encodeOne({ item, dir, preset, config, suffix, copyDir }) {
    Object.assign(item, { state: 'encoding', pct: 0, error: '', output: '', copyState: '', copiedTo: '', copyError: '', startedAt: Date.now() });
    this.changed();
    try {
      if (!fs.statSync(item.file, { throwIfNoEntry: false })?.isFile()) throw Error('Source file not found');
      mkdirp(dir);
      const dest = path.join(dir, outputName(dir, item.file, suffix) + '.mp4');
      const task = { id: item.id, src: item.file, dest, range: item.range, get pct() { return item.pct; }, set pct(value) { item.pct = value; } };
      await this.engine.encodeQueued(task, preset, config);
      Object.assign(item, { pct: 100, output: dest, tookMs: Date.now() - item.startedAt });
      if (copyDir) {
        item.copyState = 'copying';
        this.onChange();
        try {
          item.copiedTo = await copyVerified(dest, copyDir);
          item.copyState = 'copied';
        } catch (err) {
          item.copyState = 'failed';
          item.copyError = err.message;
          this.engine.report(`[COPY ERROR] ${dest}: ${err.message}`);
          return 'copy failed';
        }
      }
      return 'done';
    } catch (err) {
      Object.assign(item, { state: 'failed', error: err.message });
      this.log('error', `HandBrake Encoder: ${path.basename(item.file)} failed: ${err.message}`);
      return 'failed';
    } finally {
      if (item.state === 'encoding') item.state = 'done';
      this.changed();
    }
  }
}

module.exports = { HandBrakeEncoder };
