"""Select an AI provider and expose deterministic, safe fallbacks."""
from __future__ import annotations

import json
from typing import Any

import httpx

from ..config import get_settings


class AIProviderError(RuntimeError):
    pass


async def run_json_prompt(prompt: str, fallback: dict[str, Any]) -> tuple[dict[str, Any], str, bool]:
    """Call an optional OpenAI-compatible provider; never block AI features on it."""
    settings = get_settings()
    if settings.ai_provider != "openai_compatible" or not settings.ai_api_url or not settings.ai_api_key:
        fallback["_provider"] = "deterministic_fallback"
        fallback["_fallback_used"] = True
        return fallback, "deterministic_fallback", True
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            response = await client.post(
                settings.ai_api_url,
                headers={"Authorization": f"Bearer {settings.ai_api_key}", "Content-Type": "application/json"},
                json={
                    "model": settings.ai_model,
                    "messages": [
                        {"role": "system", "content": "Return valid JSON only. AI suggestions require human approval."},
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.2,
                },
            )
            response.raise_for_status()
            data = response.json()
        content = data["choices"][0]["message"]["content"]
        parsed = json.loads(content)
        if not isinstance(parsed, dict):
            raise AIProviderError("AI response was not a JSON object")
        parsed["_provider"] = settings.ai_provider
        parsed["_fallback_used"] = False
        return parsed, settings.ai_provider, False
    except Exception:
        fallback["_provider"] = "deterministic_fallback"
        fallback["_fallback_used"] = True
        return fallback, "deterministic_fallback", True
