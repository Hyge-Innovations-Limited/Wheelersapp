import { StyleSheet } from "react-native";

import { brand } from "@/constants/brand";
import { theme } from "@/theme";

/** The driver sign-in pages' dark button (as Continue with Apple on the driver sign-in page): phone, code. */
export const driverSignInStyles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing.sm,
    minHeight: 52,
    borderWidth: theme.borders.thick,
    borderRadius: theme.radius.sm,
    width: "100%",
    backgroundColor: brand.ink,
    borderColor: brand.ink,
    ...theme.shadows.card,
  },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.45 },
});
