export type DemoConversation = {
  id?: string;
  name: string;
  subject: string;
  message: string;
};

type Sample = {
  conversations: DemoConversation[];
  ai: string;
};

export const operationSamples: Record<string, Sample> = {
  "styled-by-amac": {
    conversations: [
      {
        name: "Ana Reyes",
        subject: "Garden wedding",
        message:
          "Could you share more details about your Garden Reception package?",
      },
      {
        name: "Mia Santos",
        subject: "Birthday celebration",
        message: "We are looking for an intimate setup for 50 guests.",
      },
    ],
    ai: "The Garden Reception includes seasonal florals and dinner for up to 80 guests starting at ₱85,000. Would you like to share your event date?",
  },
  "luna-events": {
    conversations: [
      {
        name: "Ana Reyes",
        subject: "Evening reception",
        message: "Is the Coastal Weekend package suitable for 30 guests?",
      },
      {
        name: "Paolo Cruz",
        subject: "Company celebration",
        message: "Can you tell me more about lighting for our party?",
      },
    ],
    ai: "The Coastal Weekend includes a seaside ceremony and sunset dinner starting at ₱78,000. What date are you considering?",
  },
};

export const emptyOperationSample: Sample = {
  conversations: [],
  ai: "There are no sample catalog listings for this business yet.",
};
