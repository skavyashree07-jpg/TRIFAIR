from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import TypeVar

import httpx
from google import genai
from google.genai import errors, types
from pydantic import BaseModel, ValidationError

from .config import get_settings

T = TypeVar("T", bound=BaseModel)
GEMINI_TIMEOUT_SECONDS = 90
GEMINI_MAX_ATTEMPTS = 2
GEMINI_RETRY_BACKOFF_SECONDS = 0.25
logger = logging.getLogger(__name__)
GEMINI_MAX_OUTPUT_TOKENS = 1200
GEMINI_SCHEMA_FIELDS = frozenset(
    {
        "type",
        "format",
        "description",
        "nullable",
        "enum",
        "items",
        "maxItems",
        "minItems",
        "properties",
        "required",
        "minimum",
        "maximum",
        "maxLength",
        "minLength",
        "pattern",
        "anyOf",
        "propertyOrdering",
        "minProperties",
        "maxProperties",
    }
)


class GeminiError(RuntimeError):
    pass


class GeminiNotConfigured(GeminiError):
    pass


class GeminiTimedOut(GeminiError):
    pass


class GeminiQuotaExceeded(GeminiError):
    pass


class GeminiCredentialsInvalid(GeminiError):
    pass


class GeminiUnavailable(GeminiError):
    pass


class GeminiInvalidResponse(GeminiError):
    pass


class GeminiRequestRejected(GeminiError):
    pass


class GeminiProviderError(GeminiError):
    pass


def create_client(api_key: str):
    return genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(api_version="v1", timeout=GEMINI_TIMEOUT_SECONDS * 1000),
    )


def _safe_api_error_details(exc: errors.APIError) -> tuple[int | None, str]:
    code = exc.code if type(exc.code) is int and 100 <= exc.code <= 599 else None
    raw_status = exc.status.strip().upper() if isinstance(exc.status, str) else ""
    status = raw_status if re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", raw_status) else "UNKNOWN"
    logger.error("Gemini API request failed: code=%s status=%s", code, status)
    return code, status


def _sanitize_gemini_schema(schema: dict) -> dict:
    def resolve_reference(reference: str) -> dict:
        if not reference.startswith("#/"):
            raise ValueError("Gemini response schemas only support local references.")
        target: object = schema
        for token in reference[2:].split("/"):
            token = token.replace("~1", "/").replace("~0", "~")
            if not isinstance(target, dict) or token not in target:
                raise ValueError("Gemini response schema contains an unresolved reference.")
            target = target[token]
        if not isinstance(target, dict):
            raise ValueError("Gemini response schema reference must point to an object.")
        return target

    def sanitize(node: dict, reference_stack: frozenset[str] = frozenset()) -> dict:
        reference = node.get("$ref")
        if reference is not None:
            if not isinstance(reference, str) or reference in reference_stack:
                raise ValueError("Gemini response schema contains an invalid or recursive reference.")
            resolved = sanitize(resolve_reference(reference), reference_stack | {reference})
            siblings = {
                key: value
                for key, value in node.items()
                if key != "$ref" and key in GEMINI_SCHEMA_FIELDS
            }
            return {**resolved, **sanitize(siblings, reference_stack)} if siblings else resolved

        result = {}
        for key, value in node.items():
            if key not in GEMINI_SCHEMA_FIELDS:
                continue
            if key == "properties":
                if not isinstance(value, dict):
                    raise ValueError("Gemini response schema properties must be an object.")
                properties = {}
                for name, property_schema in value.items():
                    if not isinstance(property_schema, dict):
                        raise ValueError("Gemini response schema property must be an object.")
                    properties[name] = sanitize(property_schema, reference_stack)
                result[key] = properties
            elif key == "items":
                if isinstance(value, dict):
                    result[key] = sanitize(value, reference_stack)
                elif value is not None:
                    raise ValueError("Gemini response schema does not support tuple-style items.")
            elif key == "anyOf":
                if not isinstance(value, list) or not all(isinstance(option, dict) for option in value):
                    raise ValueError("Gemini response schema anyOf must contain schema objects.")
                result[key] = [sanitize(option, reference_stack) for option in value]
            else:
                result[key] = value
        if not result:
            raise ValueError("Gemini response schema has no supported schema fields.")
        return result

    return sanitize(schema)


def gemini_response_schema(response_model: type[BaseModel]) -> dict:
    return _sanitize_gemini_schema(response_model.model_json_schema())


async def generate_structured(
    prompt: str,
    response_model: type[T],
    image: tuple[bytes, str] | None = None,
) -> T:
    settings = get_settings()
    if not settings.gemini_api_key:
        raise GeminiNotConfigured

    contents: list = [prompt]
    if image is not None:
        image_bytes, mime_type = image
        contents.append(types.Part.from_bytes(data=image_bytes, mime_type=mime_type))

    for attempt in range(GEMINI_MAX_ATTEMPTS):
        try:
            async with create_client(settings.gemini_api_key).aio as client:
                response = await asyncio.wait_for(
                    client.models.generate_content(
                        model=settings.gemini_model,
                        contents=contents,
                        config=types.GenerateContentConfig(
                            response_mime_type="application/json",
                            response_schema=gemini_response_schema(response_model),
                            max_output_tokens=GEMINI_MAX_OUTPUT_TOKENS,
                            thinking_config=types.ThinkingConfig(
                                thinking_level=types.ThinkingLevel.LOW,
                            ),
                        ),
                    ),
                    timeout=GEMINI_TIMEOUT_SECONDS,
                )
            break
        except asyncio.TimeoutError as exc:
            raise GeminiTimedOut from exc
        except errors.APIError as exc:
            code, status = _safe_api_error_details(exc)
            if code in (408, 504) or status == "DEADLINE_EXCEEDED":
                if attempt + 1 < GEMINI_MAX_ATTEMPTS:
                    await asyncio.sleep(GEMINI_RETRY_BACKOFF_SECONDS * (attempt + 1))
                    continue
                raise GeminiTimedOut from exc
            if code == 429 or status == "RESOURCE_EXHAUSTED":
                raise GeminiQuotaExceeded from exc
            if code in (401, 403, 404) or status in (
                "UNAUTHENTICATED",
                "PERMISSION_DENIED",
                "NOT_FOUND",
            ):
                raise GeminiCredentialsInvalid from exc
            if code == 400 or status == "INVALID_ARGUMENT":
                raise GeminiRequestRejected from exc
            transient = (
                code is not None and 500 <= code <= 599
            ) or status in ("INTERNAL", "UNAVAILABLE")
            if transient and attempt + 1 < GEMINI_MAX_ATTEMPTS:
                await asyncio.sleep(GEMINI_RETRY_BACKOFF_SECONDS * (attempt + 1))
                continue
            if transient:
                raise GeminiUnavailable from exc
            if code is not None and 400 <= code <= 499:
                raise GeminiRequestRejected from exc
            raise GeminiProviderError from exc
        except httpx.TimeoutException as exc:
            logger.warning("Gemini transport timed out: type=%s", type(exc).__name__)
            raise GeminiTimedOut from exc
        except httpx.TransportError as exc:
            logger.warning("Gemini transport failed: type=%s", type(exc).__name__)
            if attempt + 1 < GEMINI_MAX_ATTEMPTS:
                await asyncio.sleep(GEMINI_RETRY_BACKOFF_SECONDS * (attempt + 1))
                continue
            raise GeminiUnavailable from exc

    text = response.text
    if not isinstance(text, str) or not text.strip():
        raise GeminiInvalidResponse
    try:
        payload = json.loads(text)
        return response_model.model_validate(payload)
    except (json.JSONDecodeError, ValidationError, TypeError, ValueError) as exc:
        raise GeminiInvalidResponse from exc
