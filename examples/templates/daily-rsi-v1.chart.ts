// Copyright (c) 2026 Invinite. Licensed under the MIT License.
import { alert, defineIndicator, hline, input, plot } from "@invinite-org/chartlang-core";

export default defineIndicator({
    name: "Daily RSI Zone Exit",
    apiVersion: 1,
    overlay: true,
    inputs: { useRvol: input.bool(false) },
    compute({ bar, barstate, inputs, alert, plot, hline }) {
        // Cutler RSI: finite 14-change windows give the same reading in a scan and a replay.
        let gains = 0;
        let losses = 0;
        let priorGains = 0;
        let priorLosses = 0;
        for (let i = 0; i < 14; i++) {
            const change = bar.close[i] - bar.close[i + 1];
            const prior = bar.close[i + 1] - bar.close[i + 2];
            gains += Math.max(change, 0);
            losses += Math.max(-change, 0);
            priorGains += Math.max(prior, 0);
            priorLosses += Math.max(-prior, 0);
        }
        const total = gains + losses;
        const priorTotal = priorGains + priorLosses;
        const value = total === 0 ? 50 : 100 * gains / total;
        const previous = priorTotal === 0 ? 50 : 100 * priorGains / priorTotal;
        plot(value, { title: "RSI 14", pane: "rsi", color: "#9887ef", lineWidth: 2 });
        hline(70, { title: "70", pane: "rsi", color: "#88969e", lineStyle: "dashed" });
        hline(30, { title: "30", pane: "rsi", color: "#88969e", lineStyle: "dashed" });
        const up = previous <= 30 && value > 30;
        const down = previous >= 70 && value < 70;
        let volumeSum = 0;
        for (let i = 1; i < 21; i++) volumeSum += bar.volume[i];
        const rvol = Number.isFinite(volumeSum) && volumeSum > 0 ? 20 * bar.volume.current / volumeSum : null;
        if (barstate.isconfirmed && (up || down)) {
            const level = up ? 30 : 70;
            alert("Daily base event", { meta: { direction: up ? "up" : "down", value, previous, level,
                previousLevel: level, gap: null, rvol, passes: !inputs.useRvol || rvol !== null && rvol >= 1.5 } });
        }
    },
});
