const { Worker } = require("node:worker_threads");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_WORKER_TIMEOUT_MS = 20_000; // 20s hard timeout

class ExtractorQueue {
  constructor({
    workerPath = path.join(__dirname, "worker.js"),
    concurrency = 1,
    timeoutMs = DEFAULT_WORKER_TIMEOUT_MS,
    resourceLimits = { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32 },
  } = {}) {
    this.workerPath = workerPath;
    this.concurrency = concurrency;
    this.timeoutMs = timeoutMs;
    this.resourceLimits = resourceLimits;

    this.queue = [];
    this.activeWorkers = 0;
  }

  /**
   * Enqueues an extraction job and returns a Promise that settles with the worker outcome.
   * Runs through a serial queue (concurrency=1 default).
   */
  runTask(jobPayload) {
    return new Promise((resolve, reject) => {
      const jobId = crypto.randomUUID();
      this.queue.push({
        jobId,
        payload: { ...jobPayload, id: jobId },
        resolve,
        reject,
      });
      this._drain();
    });
  }

  _drain() {
    if (this.activeWorkers >= this.concurrency || this.queue.length === 0) {
      return;
    }

    const item = this.queue.shift();
    if (!item) return;

    this.activeWorkers++;
    this._executeWorker(item)
      .finally(() => {
        this.activeWorkers--;
        this._drain();
      });
  }

  _executeWorker(item) {
    return new Promise((done) => {
      let settled = false;
      let timer = null;
      let worker = null;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (worker) {
          try {
            worker.terminate();
          } catch {
            /* ignore termination error */
          }
        }
        item.resolve(result);
        done();
      };

      try {
        worker = new Worker(this.workerPath, {
          resourceLimits: this.resourceLimits,
        });

        timer = setTimeout(() => {
          finish({
            ok: false,
            status: "Failed",
            error: "timeout",
            errorClass: "TimeoutError",
            reason: "Extraction timed out",
            text: "",
          });
        }, this.timeoutMs);
        if (timer.unref) timer.unref();

        worker.on("message", (msg) => {
          if (msg && msg.id === item.jobId) {
            finish(msg);
          }
        });

        worker.on("error", (err) => {
          finish({
            ok: false,
            status: "Failed",
            error: "worker_crash",
            errorClass: err && err.constructor ? err.constructor.name : "WorkerError",
            reason: "Worker thread crashed or threw an error",
            text: "",
          });
        });

        worker.on("exit", (code) => {
          if (!settled && code !== 0) {
            finish({
              ok: false,
              status: "Failed",
              error: "worker_crash",
              errorClass: "WorkerError",
              reason: `Worker stopped with non-zero exit code ${code}`,
              text: "",
            });
          }
        });

        worker.postMessage(item.payload);
      } catch (err) {
        finish({
          ok: false,
          status: "Failed",
          error: "worker_crash",
          errorClass: err && err.constructor ? err.constructor.name : "WorkerError",
          reason: "Failed to spawn worker thread",
          text: "",
        });
      }
    });
  }

  get pendingCount() {
    return this.queue.length;
  }

  get isIdle() {
    return this.activeWorkers === 0 && this.queue.length === 0;
  }
}

module.exports = {
  ExtractorQueue,
  DEFAULT_WORKER_TIMEOUT_MS,
};
