import { defineIndicator, draw, input, ta } from "@invinite-org/chartlang-core";

export default defineIndicator({
    name: "Range Edge",
    apiVersion: 1,
    overlay: true,
    inputs: {
        high: input.bool(false, { title: "Draw the high instead of the low" }),
    },
    compute({ bar, inputs, ta, draw }) {
        // The low and high of the 60 days before today
        const low = ta.lowest(bar.low, 60)[1];
        const high = ta.highest(bar.high, 60)[1];
        const level = inputs.high ? high : low;
        const zone = ta.atr(14).current / 2;

        // Decorative ATR tolerance around a scalar rule, NOT automatically
        // detected support/resistance or evidence of confirmed zone touches.
        draw.rectangle(
            bar.point(-60, level + zone),
            bar.point(0, level - zone),
            { fill: "#f2c94c", fillAlpha: 0.14 },
        );
        // Draw the level itself
        draw.horizontalLine(level, { color: "#f2c94c", lineWidth: 2 });
    },
});
