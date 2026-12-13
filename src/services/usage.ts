type RecordMetric = (metric: string, ms?: number, failed?: boolean) => void;
let sink: RecordMetric = () => {};
export const observeUsage = (record: RecordMetric) => {
  sink = record;
  return () => {
    if (sink === record) sink = () => {};
  };
};
export const usage: RecordMetric = (metric, ms = 0, failed = false) => sink(metric, ms, failed);
export const captureUsage = () => sink;
