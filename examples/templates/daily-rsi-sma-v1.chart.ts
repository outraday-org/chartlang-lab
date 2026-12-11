// Copyright (c) 2026 Invinite. Licensed under the MIT License.
import { alert, defineIndicator, hline, input, plot, ta } from "@invinite-org/chartlang-core";

export default defineIndicator({
    name: "Daily Smoothed RSI Zone Exit",
    apiVersion: 1,
    overlay: true,
    inputs: { useRvol: input.bool(false) },
    compute({ bar, barstate, inputs, alert, plot, hline, ta }) {
        const rsi = ta.rsi(bar.close, 14);
        const smoothed = ta.sma(rsi, 14);
        const value = smoothed.current;
        const previous = smoothed[1];
        const up = previous <= 30 && value > 30;
        const down = previous >= 70 && value < 70;
        plot(rsi.current, { title: "RSI 14", pane: "rsi", color: "#9887ef", lineWidth: 1 });
        plot(value, { title: "RSI SMA 14", pane: "rsi", color: "#e8bc71", lineWidth: 2 });
        hline(70, { title: "70", pane: "rsi", color: "#88969e", lineStyle: "dashed" });
        hline(30, { title: "30", pane: "rsi", color: "#88969e", lineStyle: "dashed" });
        const priorVolume = ta.sma(bar.volume, 20)[1];
        const rvol = Number.isFinite(priorVolume) && priorVolume > 0 ? bar.volume.current / priorVolume : null;
        if (barstate.isconfirmed && (up || down)) {
            const level = up ? 30 : 70;
            alert("Daily base event", { meta: { direction: up ? "up" : "down", value, previous, level,
                previousLevel: level, gap: null, rvol, passes: !inputs.useRvol || rvol !== null && rvol >= 1.5 } });
        }
    },
});
