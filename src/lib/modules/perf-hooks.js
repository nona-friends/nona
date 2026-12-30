export const performance = import.meta.host.performance;
export const PerformanceEntry = import.meta.host.PerformanceEntry;
export const PerformanceMark = import.meta.host.PerformanceMark;
export const PerformanceMeasure = import.meta.host.PerformanceMeasure;
export const constants = {};
export function monitorEventLoopDelay() {
    return {
        enable() {},
        disable() {},
        reset() {},
        percentile() {
            return 0;
        },
        min: 0,
        max: 0,
        mean: 0,
        stddev: 0,
    };
}
export class PerformanceObserver {
    constructor(callback) {
        this.callback = callback;
    }
    observe() {}
    disconnect() {}
}
export default {
    performance,
    PerformanceEntry,
    PerformanceMark,
    PerformanceMeasure,
    constants,
    monitorEventLoopDelay,
    PerformanceObserver,
};
