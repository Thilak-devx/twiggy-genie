/**
 * Frontend state store for Twiggy Genie
 * Manages cart, conversation, and user state
 */

import { createContext, useContext, useState, useCallback, ReactNode } from 'react';

interface CartItem {
  dishId: string;
  dishName: string;
  quantity: number;
  price: number;
  lineTotal: number;
  allergens: string[];
  prepMinutes: number;
}

interface CartState {
  id: string | null;
  userId: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  status: string | null;
  items: CartItem[];
  total: number;
  itemCount: number;
}

interface ConversationTurn {
  turn_id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_calls: any[];
  created_at: string;
}

interface ConversationState {
  conversations: any[];
  currentConversationId: string | null;
  turns: ConversationTurn[];
  isLoading: boolean;
}

interface AppState {
  cart: CartState;
  conversation: ConversationState;
  isAuthenticated: boolean;
}

const initialCartState: CartState = {
  id: null,
  userId: null,
  restaurantId: null,
  restaurantName: null,
  status: null,
  items: [],
  total: 0,
  itemCount: 0,
};

const initialConversationState: ConversationState = {
  conversations: [],
  currentConversationId: null,
  turns: [],
  isLoading: false,
};

interface AppContextValue extends AppState {
  setCart: (cart: CartState) => void;
  addCartItem: (item: CartItem) => void;
  updateCartItem: (dishId: string, quantity: number) => void;
  removeCartItem: (dishId: string) => void;
  clearCart: () => void;
  setConversation: (conv: Partial<ConversationState>) => void;
  setConversations: (convs: any[]) => void;
  addTurn: (turn: ConversationTurn) => void;
  setTurns: (turns: ConversationTurn[]) => void;
  setCurrentConversation: (id: string | null) => void;
  setIsAuthenticated: (val: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [cart, setCartState] = useState<CartState>(initialCartState);
  const [conversation, setConversationState] = useState<ConversationState>(
    initialConversationState,
  );
  const [isAuthenticated, setIsAuthenticatedState] = useState<boolean>(false);

  const setCart = useCallback((cart: CartState) => {
    setCartState(cart);
  }, []);

  const addCartItem = useCallback((item: CartItem) => {
    setCartState((prev) => {
      const existing = prev.items.find((i) => i.dishId === item.dishId);
      if (existing) {
        const newQuantity = existing.quantity + item.quantity;
        const updatedItems = prev.items.map((i) =>
          i.dishId === item.dishId
            ? { ...i, quantity: newQuantity, lineTotal: i.price * newQuantity }
            : i,
        );
        return {
          ...prev,
          items: updatedItems,
          total: updatedItems.reduce((s, i) => s + i.lineTotal, 0),
          itemCount: updatedItems.reduce((s, i) => s + i.quantity, 0),
        };
      }
      return {
        ...prev,
        items: [...prev.items, item],
        total: prev.total + item.lineTotal,
        itemCount: prev.itemCount + item.quantity,
        restaurantId: prev.restaurantId || null,
      };
    });
  }, []);

  const updateCartItem = useCallback((dishId: string, quantity: number) => {
    setCartState((prev) => {
      if (quantity === 0) {
        const filtered = prev.items.filter((i) => i.dishId !== dishId);
        return {
          ...prev,
          items: filtered,
          total: filtered.reduce((s, i) => s + i.lineTotal, 0),
          itemCount: filtered.reduce((s, i) => s + i.quantity, 0),
        };
      }
      const updated = prev.items.map((i) =>
        i.dishId === dishId
          ? { ...i, quantity, lineTotal: i.price * quantity }
          : i,
      );
      return {
        ...prev,
        items: updated,
        total: updated.reduce((s, i) => s + i.lineTotal, 0),
        itemCount: updated.reduce((s, i) => s + i.quantity, 0),
      };
    });
  }, []);

  const removeCartItem = useCallback((dishId: string) => {
    setCartState((prev) => {
      const filtered = prev.items.filter((i) => i.dishId !== dishId);
      return {
        ...prev,
        items: filtered,
        total: filtered.reduce((s, i) => s + i.lineTotal, 0),
        itemCount: filtered.reduce((s, i) => s + i.quantity, 0),
      };
    });
  }, []);

  const clearCart = useCallback(() => {
    setCartState(initialCartState);
  }, []);

  const setConversation = useCallback((conv: Partial<ConversationState>) => {
    setConversationState((prev) => ({ ...prev, ...conv }));
  }, []);

  const setConversations = useCallback((convs: any[]) => {
    setConversationState((prev) => ({ ...prev, conversations: convs }));
  }, []);

  const addTurn = useCallback((turn: ConversationTurn) => {
    setConversationState((prev) => ({
      ...prev,
      turns: [...prev.turns, turn],
    }));
  }, []);

  const setTurns = useCallback((turns: ConversationTurn[]) => {
    setConversationState((prev) => ({ ...prev, turns }));
  }, []);

  const setCurrentConversation = useCallback((id: string | null) => {
    setConversationState((prev) => ({ ...prev, currentConversationId: id }));
  }, []);

  const setIsAuthenticated = useCallback((val: boolean) => {
    setIsAuthenticatedState(val);
  }, []);

  const value: AppContextValue = {
    cart,
    conversation,
    isAuthenticated,
    setCart,
    addCartItem,
    updateCartItem,
    removeCartItem,
    clearCart,
    setConversation,
    setConversations,
    addTurn,
    setTurns,
    setCurrentConversation,
    setIsAuthenticated,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
