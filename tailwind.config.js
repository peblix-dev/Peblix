/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        pearl: "#F3F4F6",
        visor: "#17191E",
        amberEye: "#FF9B32",
        silverEar: "#A7ADB5",
      },
      keyframes: {
        floatSlow: {
          "0%, 100%": { transform: "translate3d(0, 0px, 0)" },
          "50%": { transform: "translate3d(0, -4px, 0)" },
        },
        joyHop: {
          "0%, 100%": { transform: "translate3d(0, 0px, 0) scale(1)" },
          "30%": { transform: "translate3d(0, -11px, 0) scale(1.04)" },
          "60%": { transform: "translate3d(0, -2px, 0) scale(0.98)" },
          "80%": { transform: "translate3d(0, -6px, 0) scale(1.02)" },
        },
      },
      animation: {
        "float-slow": "floatSlow 5s ease-in-out infinite",
        "joy-hop": "joyHop 0.75s cubic-bezier(0.22, 1, 0.36, 1) infinite",
      },
    },
  },
  plugins: [],
};
