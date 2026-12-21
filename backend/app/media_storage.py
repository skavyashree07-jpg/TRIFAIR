from __future__ import annotations

from typing import BinaryIO

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from .config import get_settings


class MediaStorageNotConfigured(RuntimeError):
    pass


class MediaStorageError(RuntimeError):
    pass


class S3MediaStore:
    def __init__(self) -> None:
        settings = get_settings()
        values = (
            settings.media_s3_endpoint_url,
            settings.media_s3_bucket,
            settings.media_s3_access_key_id,
            settings.media_s3_secret_access_key,
        )
        if not all(values):
            raise MediaStorageNotConfigured(
                "Persistent product media storage is not configured. Contact the site administrator."
            )
        self.bucket = settings.media_s3_bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.media_s3_endpoint_url,
            region_name=settings.media_s3_region,
            aws_access_key_id=settings.media_s3_access_key_id,
            aws_secret_access_key=settings.media_s3_secret_access_key,
        )

    def put(self, key: str, body: BinaryIO, content_type: str, size: int) -> None:
        try:
            self.client.put_object(
                Bucket=self.bucket,
                Key=key,
                Body=body,
                ContentLength=size,
                ContentType=content_type,
                CacheControl="private, max-age=0, no-cache",
            )
        except (BotoCoreError, ClientError) as error:
            raise MediaStorageError("Persistent media storage could not save the upload.") from error

    def get(self, key: str, byte_range: str | None = None):
        try:
            parameters = {"Bucket": self.bucket, "Key": key}
            if byte_range is not None:
                parameters["Range"] = byte_range
            return self.client.get_object(**parameters)
        except ClientError as error:
            if error.response.get("ResponseMetadata", {}).get("HTTPStatusCode") == 404:
                return None
            raise MediaStorageError("Persistent media storage could not retrieve the file.") from error
        except BotoCoreError as error:
            raise MediaStorageError("Persistent media storage could not retrieve the file.") from error

    def delete(self, key: str) -> None:
        try:
            self.client.delete_object(Bucket=self.bucket, Key=key)
        except (BotoCoreError, ClientError) as error:
            raise MediaStorageError("Persistent media storage could not remove the file.") from error
