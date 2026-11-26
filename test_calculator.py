"""Tests for calculator.py — python -m unittest test_calculator -v"""

import unittest

from calculator import CalculatorError, calculate


class Arithmetic(unittest.TestCase):
    def test_precedence_and_parentheses(self):
        self.assertEqual(calculate('2 + 3 * 4'), 14)
        self.assertEqual(calculate('(2 + 3) * 4'), 20)
        self.assertEqual(calculate('2 ** 3 ** 2'), 512)   # right-associative

    def test_every_supported_operator(self):
        self.assertEqual(calculate('7 - 2'), 5)
        self.assertEqual(calculate('7 / 2'), 3.5)
        self.assertEqual(calculate('7 // 2'), 3)
        self.assertEqual(calculate('7 % 2'), 1)
        self.assertEqual(calculate('-4 + 10'), 6)

    def test_a_whole_result_prints_as_an_integer(self):
        self.assertEqual(calculate('10 / 5'), 2)
        self.assertIsInstance(calculate('10 / 5'), int)
        self.assertEqual(calculate('10 / 4'), 2.5)


class Refusals(unittest.TestCase):
    def test_nothing_but_arithmetic_runs(self):
        for expr in ('__import__("os").system("ls")', 'open("f")', 'x + 1', '[1,2]'):
            with self.assertRaises(CalculatorError):
                calculate(expr)

    def test_division_by_zero_is_an_error_not_a_crash(self):
        with self.assertRaises(CalculatorError):
            calculate('1 / 0')

    def test_a_huge_exponent_is_refused_rather_than_computed(self):
        with self.assertRaises(CalculatorError):
            calculate('9 ** 9 ** 9')

    def test_empty_and_malformed(self):
        for expr in ('', '   ', '2 +', ')('):
            with self.assertRaises(CalculatorError):
                calculate(expr)


if __name__ == '__main__':
    unittest.main()
