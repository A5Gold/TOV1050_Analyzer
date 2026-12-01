"""Optional worker context shared by synchronous and background wear APIs."""
from contextvars import ContextVar

CURRENT_WEAR_JOB = ContextVar("wear_job", default=None)


def wear_checkpoint():
    context = CURRENT_WEAR_JOB.get()
    if context is not None:
        context.check_cancelled()


def wear_progress(stage, processed=0, total=None, unit=None):
    context = CURRENT_WEAR_JOB.get()
    if context is not None:
        context.progress(stage, processed, total, unit)


def wear_publish(callback):
    context = CURRENT_WEAR_JOB.get()
    return context.publish(callback) if context is not None else callback()
