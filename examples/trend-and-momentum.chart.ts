// Copyright (c) 2026 Invinite. Licensed under the MIT License.
// Derived from the upstream pane-routing examples; see README for provenance.
import { defineIndicator, hline, input, plot, ta } from "@invinite-org/chartlang-core";

export default defineIndicator({
    name: "Trend and Momentum",
    apiVersion: 1,
    overlay: true,
    inputs: { fastLength: input.int(20, { min: 10, max: 30, title: "Fast EMA length" }) },
    compute({ bar, barstate, inputs, ta, plot, hline, alert }) {
        const crossedBelow = ta.crossunder(bar.close, 128).current;
        if (barstate.isconfirmed && crossedBelow) {
            alert("Daily close crossed below 128", { severity: "warning" });
        }
        plot(bar.close, { title: "Close", color: "#edf1ee", lineWidth: 2 });
        plot(ta.ema(bar.close, inputs.fastLength), { title: "Fast EMA", color: "#e76624", lineWidth: 2 });
        plot(ta.ema(bar.close, 50), { title: "EMA 50", color: "#00a888", lineWidth: 2, lineStyle: "dashed" });
        plot(ta.rsi(bar.close, 14), { title: "RSI 14", color: "#9887ef", lineWidth: 2, pane: "rsi" });
        hline(70, { color: "#88969e", lineStyle: "dashed", title: "70", pane: "rsi" });
        hline(30, { color: "#88969e", lineStyle: "dashed", title: "30", pane: "rsi" });
    },
});
