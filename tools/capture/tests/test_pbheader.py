import unittest
from pathlib import Path

from pbheader import read_header_timestamp

FIXTURES = Path(__file__).resolve().parents[3] / "test" / "fixtures" / "renfe"


def varint(n: int) -> bytes:
    out = bytearray()
    while True:
        byte = n & 0x7F
        n >>= 7
        if n:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def field(number: int, wire_type: int, payload: bytes) -> bytes:
    key = varint((number << 3) | wire_type)
    if wire_type == 2:
        return key + varint(len(payload)) + payload
    return key + payload


class ReadHeaderTimestampTest(unittest.TestCase):
    def test_real_vehicle_positions_snapshot(self):
        data = (FIXTURES / "vehicle_positions-20261109T081808Z.pb").read_bytes()
        # Decoded by hand from the first bytes of the capture: 2026-11-09 08:18:03 UTC.
        self.assertEqual(read_header_timestamp(data), 1794212283)

    def test_empty_input(self):
        self.assertIsNone(read_header_timestamp(b""))

    def test_truncated_input(self):
        data = (FIXTURES / "vehicle_positions-20261109T081808Z.pb").read_bytes()
        self.assertIsNone(read_header_timestamp(data[:6]))

    def test_message_without_header(self):
        entity = field(2, 2, field(1, 2, b"id-1"))
        self.assertIsNone(read_header_timestamp(entity))

    def test_header_without_timestamp(self):
        header = field(1, 2, field(1, 2, b"2.0"))
        self.assertIsNone(read_header_timestamp(header))

    def test_skips_unknown_fields_of_every_wire_type(self):
        header_body = (
            field(1, 2, b"2.0")
            + field(9, 1, b"\x00" * 8)  # fixed64
            + field(10, 5, b"\x00" * 4)  # fixed32
            + field(2, 0, varint(0))  # incrementality
            + field(3, 0, varint(1700000000))
        )
        data = field(7, 0, varint(5)) + field(1, 2, header_body) + field(2, 2, b"x")
        self.assertEqual(read_header_timestamp(data), 1700000000)

    def test_garbage_does_not_raise(self):
        self.assertIsNone(read_header_timestamp(b"<html>Service Unavailable</html>"))
        self.assertIsNone(read_header_timestamp(b"\xff" * 20))


if __name__ == "__main__":
    unittest.main()
