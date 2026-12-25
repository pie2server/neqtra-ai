"""Takes the place of Dograh's vobiz/serializers.py, which only passes VobizFrameSerializer on.

Dograh hangs up when the AI fails. With this, Vobiz asks Neqtra instead, and Neqtra rings the customer's phone.
"""
import os

from fastapi import Response
from pipecat.frames.frames import CancelFrame, EndFrame
from pipecat.serializers.vobiz import VobizFrameSerializer as _Original
from pipecat.utils.enums import EndTaskReason

from api.utils import telephony_helper

from .provider import VobizProvider

__all__ = ["VobizFrameSerializer"]

NO_ANSWER_URL = f"{os.environ['NEQTRA_HOOK_URL']}/no-answer/{os.environ['NEQTRA_HOOK_TOKEN']}" if os.environ.get("NEQTRA_HOOK_TOKEN") else ""


class VobizFrameSerializer(_Original):
    async def serialize(self, frame):
        # A cancel without a reason is a crash or a restart. Vobiz goes on to <Redirect> when the line is left open.
        crashed = isinstance(frame, CancelFrame) and frame.reason is None
        failed = isinstance(frame, (CancelFrame, EndFrame)) and frame.reason == EndTaskReason.PIPELINE_ERROR.value
        if NO_ANSWER_URL and (crashed or failed):
            self._hangup_attempted = True
            return None
        return await super().serialize(frame)


if NO_ANSWER_URL:
    _start = VobizProvider.start_inbound_stream

    async def _start_with_fallback(self, **kwargs):
        response = await _start(self, **kwargs)
        xml = response.body.decode().replace("</Response>", f'<Redirect method="POST">{NO_ANSWER_URL}</Redirect></Response>')
        return Response(content=xml, media_type="application/xml")

    def _refuse(*_args):
        # Strangers get this answer too, so it can't hold the link. An empty error makes Vobiz use its own fallback address.
        return Response(status_code=503)

    VobizProvider.start_inbound_stream = _start_with_fallback
    VobizProvider.generate_validation_error_response = staticmethod(_refuse)
    telephony_helper.generic_hangup_response = _refuse
