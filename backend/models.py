"""Validated data structures shared by the CLI, agent, and HTTP API.

Message describes one conversation turn; Reply describes a model result with
text, questions, and a completion flag. Pydantic validators reject malformed
fields and contradictory replies. validate_history checks conversation-level
constraints before any request reaches the model."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StringConstraints, UUID4, field_validator, model_validator

Question = Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=2000)]
Text = Annotated[str, StringConstraints(strict=True, max_length=12000)]


class Message(BaseModel):
    """One disclosed turn plus optional UI/CLI control metadata."""
    # The frontend also sends presentation-only fields such as `auto`.
    role: Literal["user", "assistant"]
    text: Text
    questions: list[Question] = Field(default_factory=list, max_length=6)
    refusedQuestion: Question | None = None
    finished: StrictBool | None = None
    action: Literal["proceed", "stop"] | None = None

    @model_validator(mode="after")
    def fields_match_role(self):
        if self.role == "user" and (self.questions or self.finished is not None):
            raise ValueError("Only assistant messages may contain questions or finished.")
        if self.role == "assistant" and (self.action or self.refusedQuestion):
            raise ValueError("Only user messages may contain actions or refusals.")
        if self.finished and self.questions:
            raise ValueError("A finished response cannot contain questions.")
        if not self.text.strip() and not self.questions:
            raise ValueError("Message is empty.")
        return self


class Reply(BaseModel):
    """Participant-visible result; reasoning and unexpected fields are excluded."""
    model_config = ConfigDict(extra="forbid")
    text: Text
    questions: list[Question] = Field(max_length=6)
    finished: StrictBool

    @model_validator(mode="after")
    def coherent(self):
        if self.finished and self.questions:
            raise ValueError("Finished response contains questions.")
        if not self.text.strip() and not self.questions:
            raise ValueError("Empty model response.")
        return self


class StudyResult(BaseModel):
    """A submitted reflection; preserve the browser transcript for grouped exports."""
    scenario: Literal["paris", "tokyo", "retirement", "chicago"]
    condition: Literal["batch", "sequential"]
    messages: list[dict] = Field(min_length=1, max_length=80)
    ratings: dict[str, StrictInt]
    comment: Annotated[str, StringConstraints(strict=True, max_length=10000)]

    @field_validator("messages")
    @classmethod
    def validate_transcript(cls, messages):
        # A saved conversation can end with either role, unlike a chat request.
        # Validate each turn without removing presentation fields such as auto.
        for message in messages:
            Message.model_validate(message)
        return messages

    @field_validator("ratings")
    @classmethod
    def complete_ratings(cls, ratings):
        if set(ratings) != {str(i) for i in range(6)} or any(not 1 <= value <= 5 for value in ratings.values()):
            raise ValueError("Please complete all six ratings.")
        return ratings


class ResultRequest(BaseModel):
    """Anonymous participant ID and one completed or early-ended study round."""
    participantId: UUID4
    result: StudyResult


def validate_history(messages: list[Message]):
    """Check transcript shape, total question count, and refusal references."""
    if not 1 <= len(messages) <= 80 or messages[0].role != "user" or messages[-1].role != "user":
        raise ValueError("Send 1–80 messages, starting and ending with a user.")
    # Consecutive user messages are allowed for individual batch refusal events.
    if any(a.role == b.role == "assistant" for a, b in zip(messages, messages[1:])):
        raise ValueError("Consecutive assistant messages are invalid.")
    asked = [q for m in messages if m.role == "assistant" for q in m.questions]
    if len(asked) > 6:
        raise ValueError("Conversation exceeds the six-question budget.")
    for m in messages:
        if m.refusedQuestion and m.refusedQuestion not in asked:
            raise ValueError("Refusal must identify a question in this conversation.")
