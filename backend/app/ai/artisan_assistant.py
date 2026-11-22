"""AI-assisted artisan listing and learning suggestions."""
from __future__ import annotations

from typing import Any

from .provider import run_json_prompt


async def suggest_listing(description: str, craft_hint: str = "") -> dict[str, Any]:
    text = " ".join(description.split())
    words = [word.strip(".,") for word in text.split() if len(word.strip(".,")) > 3]
    category = craft_hint.strip() or ("Handcrafted Textile" if any(
        word.lower() in {"cotton", "silk", "woven", "textile", "fabric"} for word in words
    ) else "Traditional Handicraft")
    title_words = words[:7]
    title = (" ".join(title_words).title() or "Handcrafted Traditional Item")[:120]
    tags = sorted(set(word.lower() for word in words if len(word) >= 5))[:8]
    fallback = {
        "title": title,
        "description": text[:1000] or "A locally made traditional craft.",
        "category": category,
        "tags": tags,
        "photography_suggestions": [
            "Use natural daylight and a plain background.",
            "Show the complete item and one close-up of the craftsmanship.",
            "Do not use images of another artisan or community without consent.",
        ],
        "generated": True,
        "requires_human_approval": True,
        "disclaimer": "AI-generated suggestion. The artisan and authorized NGO must review it.",
    }
    prompt = (
        "Create an approved-trade listing suggestion. "
        f"Craft hint: {craft_hint}. Description: {text[:1500]}. "
        "Return title, description, category, tags, photography_suggestions, and a disclaimer."
    )
    return (await run_json_prompt(prompt, fallback))[0]
