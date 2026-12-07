import { defineIndicator, input } from "@invinite-org/chartlang-core";

// Compare round-trip decimal prices exactly at the inclusive 98% / 102% boundary.
function centsRatio(open: number, previous: number, percent: number) {
    function parts(value: number) {
        const [mantissa, exponent = "0"] = value.toString().split("e");
        const [whole, fraction = ""] = mantissa.split(".");
        return { digits: BigInt(whole + fraction), power: Number(exponent) - fraction.length };
    }
    const a = parts(open), b = parts(previous);
    const scale = Math.min(a.power, b.power);
    const left = a.digits * 100n * 10n ** BigInt(a.power - scale);
    const right = b.digits * BigInt(percent) * 10n ** BigInt(b.power - scale);
    return left < right ? -1 : left > right ? 1 : 0;
}

// Sum the exact window in fixed order rather than carrying a rolling sum
// whose floating-point residue depends on how much history preceded it.
function meanAt(source: { readonly [n: number]: number }, length: number, offset: number) {
    const anchor = source[offset];
    let delta = 0;
    for (let i = 1; i < 200; i++) {
        if (i >= length) break;
        delta += source[offset + i] - anchor;
    }
    return anchor + delta / length;
}

export default defineIndicator({
    name: "Daily screens v1",
    apiVersion: 1,
    overlay: true,
    inputs: {
        family: input.int(1, { min: 1, max: 3 }), // 1 channel, 2 SMA, 3 gap
        length: input.int(20, { min: 2, max: 200 }),
        slow: input.int(50, { min: 2, max: 200 }),
        down: input.bool(false),
        useRvol: input.bool(false),
    },
    compute({ bar, barstate, inputs, ta, plot, alert }) {
        const { family, length, slow, down, useRvol } = inputs;
        let up = false, dn = false;
        let value = bar.close.current, previous = bar.close[1];
        let upper = NaN, lower = NaN, oldUpper = NaN, oldLower = NaN;
        let gap: number | null = null;
        if (family === 1) {
            const highs = ta.highest(bar.high, length), lows = ta.lowest(bar.low, length);
            upper = highs[1]; lower = lows[1]; oldUpper = highs[2]; oldLower = lows[2];
            up = value > upper && previous <= oldUpper;
            dn = value < lower && previous >= oldLower;
        } else if (family === 2) {
            // Explicit deepest reads size the pinned runtime's OHLCV ring.
            const previousReady = slow !== 200 || Number.isFinite(bar.close[200]);
            value = meanAt(bar.close, length, 0); previous = previousReady ? meanAt(bar.close, length, 1) : NaN;
            upper = lower = meanAt(bar.close, slow, 0); oldUpper = oldLower = previousReady ? meanAt(bar.close, slow, 1) : NaN;
            up = value > upper && previous <= oldUpper;
            dn = value < lower && previous >= oldLower;
        } else if (Number.isFinite(previous) && previous > 0) {
            upper = lower = oldUpper = oldLower = previous;
            const open = bar.open.current;
            const ratio = open / previous - 1;
            if (Number.isFinite(ratio)) {
                gap = ratio;
                up = centsRatio(open, previous, 102) >= 0 && value > open && bar.low.current > previous;
                dn = centsRatio(open, previous, 98) <= 0 && value < open && bar.high.current < previous;
            }
        }
        const mean = Number.isFinite(bar.volume[20]) ? meanAt(bar.volume, 20, 1) : NaN;
        const ratio = mean > 0 ? bar.volume.current / mean : NaN;
        const rvol = Number.isFinite(ratio) ? ratio : null;
        plot(down ? lower : upper, { title: "Rule level", color: "#d39b55", lineWidth: 2 });
        if (family === 2) plot(value, { title: "Fast SMA", color: "#59afbc", lineWidth: 2 });
        if (barstate.isconfirmed && (up || dn)) {
            alert("Daily base event", { meta: {
                direction: up ? "up" : "down", value, previous, level: up ? upper : lower,
                previousLevel: up ? oldUpper : oldLower, gap, rvol, passes: !useRvol || rvol !== null && rvol >= 1.5,
            } });
        }
    },
});
