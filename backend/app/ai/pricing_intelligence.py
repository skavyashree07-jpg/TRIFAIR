"""Explain server-calculated fair prices; never compute or override authoritative totals."""
from __future__ import annotations

from typing import Any

from .provider import run_json_prompt


async def explain_price(price: dict[str, Any]) -> dict[str, Any]:
    components = price["components"]
    fallback = {
        "summary": (
            f"The artisan share is {price['artisan_share']:.2f} "
            f"({price['artisan_pct']:.1f}% of the calculated total)."
        ),
        "breakdown": {
            "materials": components["materials"],
            "labour": components["labour"],
            "ngo_support": components["ngo"],
            "shipping": components["shipping"],
            "platform_fee": components["fee"],
        },
        "fairness_indicator": "Requires human review" if price["artisan_pct"] < 50 else "Minimum-share transparency met",
        "generated": True,
        "requires_human_approval": True,
        "calculation_authoritative": True,
    }
    prompt = f"Explain this authoritative fair-price breakdown without changing it: {price}"
    return (await run_json_prompt(prompt, fallback))[0]
