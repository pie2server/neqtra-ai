"""Makes the bucket for call recordings if needed, and closes it to anyone without a signed link. Safe to repeat."""
import os

from minio import Minio

bucket = os.environ["S3_BUCKET"]
client = Minio("minio:9000", os.environ["AWS_ACCESS_KEY_ID"], os.environ["AWS_SECRET_ACCESS_KEY"], secure=False)
if not client.bucket_exists(bucket):
    client.make_bucket(bucket)
client.delete_bucket_policy(bucket)
print("private:", bucket)
