// Copyright (c) 2026 Invinite. Licensed under the MIT License.
// Derived from the upstream pane-routing examples; see README for provenance.
import { defineIndicator, hline, input, plot, ta } from "@invinite-org/chartlang-core";

export default defineIndicator({
    name: "Trend and Momentum",
    apiVersion: 1,
    overlay: true,
    inputs: {
        fastLength: input.int(20, { min: 10, max: 30, title: "Fast EMA length" }),
        replayLevel: input.float(128, { title: "Replay price level" }),
        showReplayLevel: input.bool(false, { title: "Show replay price level" }),
    },
    compute({ bar, barstate, inputs, ta, plot, hline, alert }) {
        const crossedBelow = ta.crossunder(bar.close, inputs.replayLevel).current;
        if (barstate.isconfirmed && crossedBelow) {
            alert("Daily close crossed below " + inputs.replayLevel, { severity: "warning" });
        }
        if (inputs.showReplayLevel) {
            hline(inputs.replayLevel, { color: "#88969e", lineStyle: "dashed", title: "Replay price level" });
        }
        plot(ta.ema(bar.close, inputs.fastLength), { title: "Fast EMA", color: "#e76624", lineWidth: 2 });
        plot(ta.ema(bar.close, 50), { title: "EMA 50", color: "#00a888", lineWidth: 2, lineStyle: "dashed" });
        plot(ta.rsi(bar.close, 14), { title: "RSI 14", color: "#9887ef", lineWidth: 2, pane: "rsi" });
        hline(70, { color: "#88969e", lineStyle: "dashed", title: "70", pane: "rsi" });
        hline(30, { color: "#88969e", lineStyle: "dashed", title: "30", pane: "rsi" });
    },
});
